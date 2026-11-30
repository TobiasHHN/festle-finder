import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { FALLBACK_CENTER_NAME, WIDE_BREAKPOINT } from './constants';
import { EventList } from './EventList';
import { FilterBar } from './FilterBar';
import Map from './Map';
import { MIN_TOUCH_TARGET, colors, interactiveStyle, radii, spacing, typography } from './theme';
import { useEventSearch } from './useEventSearch';
import { useStartPosition } from './useStartPosition';

type PressState = { pressed: boolean; hovered?: boolean; focused?: boolean };
type Panel = 'map' | 'list';

const LIST_COLUMN_WIDTH = 380;
const FALLBACK_HINT = `Standort nicht verfügbar – es wird ${FALLBACK_CENTER_NAME} angezeigt.`;

function summaryText(count: number, hasMore: boolean, radiusKm: number): string {
  const n = new Intl.NumberFormat('de-DE').format(count);
  const km = new Intl.NumberFormat('de-DE').format(radiusKm);
  const noun = count === 1 && !hasMore ? 'Veranstaltung' : 'Veranstaltungen';
  return `${hasMore ? 'Mindestens ' : ''}${n} ${noun} im Umkreis von ${km} km`;
}

function ToggleButton({
  label,
  selected,
  onPress,
  last,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  last?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={(s: PressState) => [
        styles.toggleButton,
        last && styles.toggleLast,
        selected ? styles.toggleSelected : interactiveStyle(s),
        selected && s.focused ? interactiveStyle({ focused: true }) : null,
      ]}
    >
      <Text style={[styles.toggleText, selected && styles.toggleTextSelected]}>{label}</Text>
    </Pressable>
  );
}

export function SearchScreen() {
  const { width } = useWindowDimensions();
  const wide = width >= WIDE_BREAKPOINT;
  const startPos = useStartPosition();
  const search = useEventSearch(startPos.status === 'ready' ? startPos.center : null);
  const [panel, setPanel] = useState<Panel>('map');
  const [filtersOpen, setFiltersOpen] = useState(false);

  const mapCenter = search.center ?? (startPos.status === 'ready' ? startPos.center : null);
  const busy = search.status === 'loading' || search.status === 'idle';
  const showSummary = search.status === 'ready' || search.status === 'loadingMore';

  const filterBar = (
    <FilterBar
      radiusKm={search.radiusKm}
      onRadiusChange={search.setRadius}
      preset={search.range.preset}
      onPresetChange={search.setPreset}
      onCustomRange={search.setCustomRange}
      types={search.types}
      onToggleType={search.toggleType}
      city={search.city}
      onCityChange={search.setCity}
    />
  );

  const list = (
    <EventList
      items={search.items}
      status={search.status}
      hasMore={search.nextCursor !== null}
      onLoadMore={search.loadMore}
      onRetry={search.retry}
      header={wide ? filterBar : undefined}
    />
  );

  const map = mapCenter ? (
    <Map
      center={mapCenter}
      radiusKm={search.radiusKm}
      events={search.items}
      onSearchHere={search.setCenter}
    />
  ) : (
    <View style={styles.mapPending} />
  );

  return (
    <View style={styles.screen}>
      <View style={styles.intro}>
        <Text style={styles.h1} accessibilityRole="header" aria-level={1}>
          Veranstaltungen in deiner Nähe
        </Text>
        <View accessibilityLiveRegion="polite">
          {startPos.status === 'pending' ? (
            <Text style={styles.meta}>Standort wird ermittelt…</Text>
          ) : showSummary && !busy ? (
            <Text style={styles.meta}>
              {summaryText(search.items.length, search.nextCursor !== null, search.radiusKm)}
            </Text>
          ) : null}
        </View>
        <View accessibilityLiveRegion="polite">
          {startPos.status === 'ready' && startPos.source === 'fallback' ? (
            <View style={styles.hint}>
              <Text style={styles.hintText}>{FALLBACK_HINT}</Text>
            </View>
          ) : null}
        </View>
      </View>

      {wide ? (
        <View style={styles.wideBody}>
          <View style={styles.listColumn}>{list}</View>
          <View style={styles.mapColumn}>{map}</View>
        </View>
      ) : (
        <View style={styles.narrowBody}>
          <View style={styles.controls}>
            <View style={styles.toggle} accessibilityRole="tablist">
              <ToggleButton label="Karte" selected={panel === 'map'} onPress={() => setPanel('map')} />
              <ToggleButton
                label="Liste"
                selected={panel === 'list'}
                onPress={() => setPanel('list')}
                last
              />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: filtersOpen }}
              onPress={() => setFiltersOpen((o) => !o)}
              style={(s: PressState) => [styles.filterButton, interactiveStyle(s)]}
            >
              <Text style={styles.filterButtonText}>{filtersOpen ? 'Filter ausblenden' : 'Filter'}</Text>
            </Pressable>
          </View>
          <ScrollView style={[styles.filtersNarrow, !filtersOpen && styles.filtersHidden]}>
            {filterBar}
          </ScrollView>
          <View style={styles.panel}>{panel === 'map' ? map : list}</View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, minHeight: 0, backgroundColor: colors.background },
  intro: {
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  h1: { ...typography.h1, color: colors.text },
  meta: { ...typography.meta, color: colors.muted },
  hint: {
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radii.md,
    backgroundColor: colors.accentSoft,
  },
  hintText: { ...typography.meta, color: colors.text },
  wideBody: { flex: 1, minHeight: 0, flexDirection: 'row' },
  listColumn: { width: LIST_COLUMN_WIDTH, flexShrink: 0, minHeight: 0 },
  mapColumn: { flex: 1, minWidth: 0, minHeight: 0, padding: spacing.sm },
  mapPending: { flex: 1 },
  narrowBody: { flex: 1, minHeight: 0 },
  controls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  toggle: {
    flexDirection: 'row',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    backgroundColor: colors.surface,
  },
  toggleButton: {
    minHeight: MIN_TOUCH_TARGET,
    minWidth: 88,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRightWidth: 1,
    borderRightColor: colors.border,
  },
  toggleLast: { borderRightWidth: 0 },
  toggleSelected: { backgroundColor: colors.accent },
  toggleText: { ...typography.body, fontWeight: '600', color: colors.text },
  toggleTextSelected: { color: colors.accentText },
  filterButton: {
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  filterButtonText: { ...typography.body, fontWeight: '600', color: colors.accent },
  filtersNarrow: { maxHeight: 320, flexGrow: 0 },
  filtersHidden: { display: 'none' },
  panel: { flex: 1, minHeight: 0, padding: spacing.sm },
});
