import { useEffect, type ReactNode } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type TextStyle,
} from 'react-native';
import { Link } from 'expo-router';
import { Button } from '../../ui/Button';
import { Loading } from '../../ui/Loading';
import { getConfig } from '../../config';
import type { EventDetails } from '../../api/types';
import { formatLocalDateTime } from '../map/dateRange';
import { eventTypeLabel } from '../map/eventTypes';
import {
  MIN_TOUCH_TARGET,
  colors,
  eventTypeColor,
  interactiveStyle,
  radii,
  spacing,
} from '../map/theme';
import { formatAddress, formatMoney } from './format';
import { imageUrls } from './imageUrls';
import { useEventDetails } from './useEventDetails';

export interface EventDetailsScreenProps {
  id: string;
  onTitle?: (title: string) => void;
  /** Extra content rendered below the header in the ready state (e.g. role-specific actions). */
  renderActions?: (event: EventDetails) => ReactNode;
}

type PressState = { pressed: boolean; hovered?: boolean; focused?: boolean };

function BackLink() {
  return (
    <Link href="/" asChild>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Zurück zur Übersicht"
        style={(s: PressState) => [styles.back, interactiveStyle(s)]}
      >
        <Text style={styles.backText} aria-hidden importantForAccessibility="no">
          ←
        </Text>
        <Text style={styles.backText}>Zurück zur Übersicht</Text>
      </Pressable>
    </Link>
  );
}

function Page({ children }: { children: ReactNode }) {
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.scrollContent}>
      <View style={styles.column}>{children}</View>
    </ScrollView>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" aria-level={2} style={styles.h2}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function Row({ name, amount, first }: { name: string; amount?: string; first: boolean }) {
  return (
    <View style={[styles.row, !first && styles.rowDivider]}>
      <Text style={[styles.rowName, styles.wrap]}>{name}</Text>
      {amount !== undefined && <Text style={styles.rowAmount}>{amount}</Text>}
    </View>
  );
}

function Details({
  event,
  renderActions,
}: {
  event: EventDetails;
  renderActions?: (event: EventDetails) => ReactNode;
}) {
  const urls = imageUrls(getConfig().cloudfrontDomain, event.imageKeys);
  const label = (i: number) => `Bild ${i + 1} von ${urls.length} – ${event.title}`;
  const start = formatLocalDateTime(event.startsAt);
  const when = event.endsAt ? `${start} – ${formatLocalDateTime(event.endsAt)}` : start;
  const description = event.description?.trim();

  return (
    <>
      <BackLink />
      {urls.length > 0 && (
        <Image
          source={{ uri: urls[0] }}
          alt={label(0)}
          accessibilityLabel={label(0)}
          resizeMode="cover"
          style={styles.hero}
        />
      )}
      <View style={styles.header}>
        <View style={[styles.pill, { backgroundColor: eventTypeColor(event.type) }]}>
          <Text style={styles.pillText}>{eventTypeLabel(event.type)}</Text>
        </View>
        <Text accessibilityRole="header" aria-level={1} style={[styles.h1, styles.wrap]}>
          {event.title}
        </Text>
      </View>
      <View style={styles.facts}>
        <View style={styles.fact}>
          <Text style={styles.factLabel}>Wann</Text>
          <Text style={styles.factValue}>{when}</Text>
        </View>
        <View style={styles.fact}>
          <Text style={styles.factLabel}>Wo</Text>
          <View style={styles.factLines}>
            {formatAddress(event.address).map((line, i) => (
              <Text key={i} style={[styles.factValue, styles.wrap]}>
                {line}
              </Text>
            ))}
          </View>
        </View>
      </View>

      {description ? (
        <Section title="Beschreibung">
          <Text style={[styles.body, styles.wrap]}>{description}</Text>
        </Section>
      ) : null}

      {event.prices.length > 0 && (
        <Section title="Preise">
          <View>
            {event.prices.map((p, i) => (
              <Row key={i} first={i === 0} name={p.label} amount={formatMoney(p)} />
            ))}
          </View>
        </Section>
      )}

      {event.menu.length > 0 && (
        <Section title="Speisekarte">
          <View>
            {event.menu.map((m, i) => (
              <Row
                key={i}
                first={i === 0}
                name={m.name}
                amount={m.price ? formatMoney(m.price) : undefined}
              />
            ))}
          </View>
        </Section>
      )}

      {urls.length > 1 && (
        <Section title="Bilder">
          <View style={styles.grid}>
            {urls.slice(1).map((uri, i) => (
              <View key={uri + i} style={styles.gridCell}>
                <Image
                  source={{ uri }}
                  alt={label(i + 1)}
                  accessibilityLabel={label(i + 1)}
                  resizeMode="cover"
                  style={styles.gridImage}
                />
              </View>
            ))}
          </View>
        </Section>
      )}

      {renderActions?.(event)}
    </>
  );
}

export function EventDetailsScreen({ id, onTitle, renderActions }: EventDetailsScreenProps) {
  const state = useEventDetails(id);
  const title = state.status === 'ready' ? state.event.title : null;

  useEffect(() => {
    if (title !== null) onTitle?.(title);
  }, [title, onTitle]);

  if (state.status === 'loading') {
    return (
      <Page>
        <View style={styles.center}>
          <Loading />
        </View>
      </Page>
    );
  }

  if (state.status === 'notFound') {
    return (
      <Page>
        <BackLink />
        <View style={styles.header}>
          <Text accessibilityRole="header" aria-level={1} style={styles.h1}>
            Veranstaltung nicht gefunden
          </Text>
          <Text style={styles.body}>
            Vielleicht wurde sie entfernt. Entdecke andere Veranstaltungen in der Übersicht.
          </Text>
        </View>
      </Page>
    );
  }

  if (state.status === 'error') {
    return (
      <Page>
        <BackLink />
        <View style={styles.header} accessibilityLiveRegion="polite" aria-live="polite">
          <Text style={styles.body}>
            Die Veranstaltung konnte nicht geladen werden. Prüfe deine Verbindung und versuche es
            erneut.
          </Text>
          <Button label="Erneut versuchen" onPress={state.retry} style={{ alignSelf: 'flex-start' }} />
        </View>
      </Page>
    );
  }

  return (
    <Page>
      <Details event={state.event} renderActions={renderActions} />
    </Page>
  );
}

// react-native-web passes these through; RN types do not know them.
const wrap = { overflowWrap: 'anywhere', wordBreak: 'break-word' } as TextStyle;

const styles = StyleSheet.create({
  wrap,
  page: { flex: 1, backgroundColor: colors.background },
  scrollContent: { paddingVertical: spacing.lg, paddingBottom: spacing.xxl * 2 },
  column: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: spacing.lg,
    gap: spacing.xl,
  },
  back: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.sm,
    marginLeft: -spacing.sm,
    borderRadius: radii.md,
  },
  backText: { fontSize: 14, lineHeight: 20, color: colors.muted },
  hero: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: 12,
    backgroundColor: colors.border,
  },
  header: { gap: spacing.md },
  pill: {
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radii.pill,
  },
  pillText: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.accentText },
  h1: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700',
    letterSpacing: -0.4,
    color: colors.text,
    flexShrink: 1,
    minWidth: 0,
  },
  facts: { gap: spacing.lg },
  fact: { gap: spacing.xs },
  factLabel: { fontSize: 13, lineHeight: 18, color: colors.muted },
  factLines: { gap: 2 },
  factValue: { fontSize: 16, lineHeight: 24, color: colors.text },
  section: {
    gap: spacing.md,
    paddingTop: spacing.xl,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  h2: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.muted },
  body: { fontSize: 16, lineHeight: 24, color: colors.text },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.lg,
    paddingVertical: spacing.md,
  },
  rowDivider: { borderTopWidth: 1, borderTopColor: colors.border },
  rowName: { flex: 1, minWidth: 0, fontSize: 16, lineHeight: 24, color: colors.text },
  rowAmount: {
    fontSize: 16,
    lineHeight: 24,
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  gridCell: { width: '48%', flexGrow: 1 },
  gridImage: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: radii.md,
    backgroundColor: colors.border,
  },
  center: { alignItems: 'center', paddingVertical: spacing.xxl * 2 },
});
