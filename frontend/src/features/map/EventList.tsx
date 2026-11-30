import type { ReactElement, ReactNode } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Link } from 'expo-router';
import type { PublicEvent } from '../../api/types';
import { formatDistance, formatLocalDateTime } from './dateRange';
import { eventTypeLabel } from './eventTypes';
import {
  MIN_TOUCH_TARGET,
  colors,
  eventTypeColor,
  interactiveStyle,
  radii,
  spacing,
  typography,
} from './theme';

export type EventListStatus = 'idle' | 'loading' | 'loadingMore' | 'ready' | 'error';

export interface EventListProps {
  items: PublicEvent[];
  status: EventListStatus;
  hasMore: boolean;
  onLoadMore: () => void;
  onRetry: () => void;
  header?: ReactElement;
}

type PressState = { pressed: boolean; hovered?: boolean; focused?: boolean };

function EventRow({ item }: { item: PublicEvent }) {
  const date = formatLocalDateTime(item.startsAt);
  const distance = formatDistance(item.distanceKm);
  const city = item.address.city;
  return (
    <Link href={`/events/${item.id}`} asChild>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${item.title}, ${date}, ${city}, ${distance}`}
        style={(s: PressState) => [styles.row, interactiveStyle(s)]}
      >
        <View style={[styles.badge, { backgroundColor: eventTypeColor(item.type) }]}>
          <Text style={styles.badgeText}>{eventTypeLabel(item.type)}</Text>
        </View>
        <View style={styles.rowText}>
          <Text style={styles.title} numberOfLines={2}>
            {item.title}
          </Text>
          <Text style={styles.meta}>
            <Text style={styles.tabular}>{date}</Text>
          </Text>
          <View style={styles.cityLine}>
            <Text style={[styles.meta, styles.city]} numberOfLines={1}>
              {city}
            </Text>
            <Text style={[styles.meta, styles.tabular]}>{distance}</Text>
          </View>
        </View>
      </Pressable>
    </Link>
  );
}

function Message({ children }: { children: ReactNode }) {
  return (
    <View style={styles.message} accessibilityLiveRegion="polite">
      {children}
    </View>
  );
}

export function EventList({ items, status, hasMore, onLoadMore, onRetry, header }: EventListProps) {
  let empty: ReactElement | null = null;
  if (status === 'loading') {
    empty = (
      <Message>
        <ActivityIndicator color={colors.accent} />
        <Text style={styles.body}>Veranstaltungen werden geladen…</Text>
      </Message>
    );
  } else if (status === 'error') {
    empty = (
      <Message>
        <Text style={styles.body}>
          Die Veranstaltungen konnten nicht geladen werden. Prüfe deine Verbindung und versuche es
          erneut.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={onRetry}
          style={(s: PressState) => [styles.button, interactiveStyle(s)]}
        >
          <Text style={styles.buttonText}>Erneut versuchen</Text>
        </Pressable>
      </Message>
    );
  } else if (status === 'ready' && items.length === 0) {
    empty = (
      <Message>
        <Text style={styles.title}>Keine Veranstaltungen gefunden</Text>
        <Text style={styles.meta}>Vergrößere den Umkreis oder ändere die Filter.</Text>
      </Message>
    );
  }

  const loadingMore = status === 'loadingMore';
  const footer =
    hasMore && items.length > 0 ? (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: loadingMore }}
        disabled={loadingMore}
        onPress={onLoadMore}
        style={(s: PressState) => [styles.button, loadingMore && styles.disabled, interactiveStyle(s)]}
      >
        <Text style={styles.buttonText}>{loadingMore ? 'Wird geladen…' : 'Mehr laden'}</Text>
      </Pressable>
    ) : null;

  return (
    <FlatList
      data={status === 'error' ? [] : items}
      keyExtractor={(e) => e.id}
      renderItem={({ item }) => <EventRow item={item} />}
      ListHeaderComponent={header}
      ListEmptyComponent={empty ?? undefined}
      ListFooterComponent={footer ?? undefined}
      contentContainerStyle={styles.content}
    />
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.sm },
  row: {
    flexDirection: 'row',
    gap: spacing.md,
    minHeight: MIN_TOUCH_TARGET,
    padding: spacing.md,
    marginBottom: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  rowText: { flex: 1, minWidth: 0, gap: spacing.xs },
  badge: {
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radii.md,
  },
  badgeText: { ...typography.meta, fontWeight: '600', color: colors.accentText },
  title: { ...typography.title, color: colors.text },
  meta: { ...typography.meta, color: colors.muted },
  tabular: { fontVariant: ['tabular-nums'] },
  cityLine: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center', minWidth: 0 },
  city: { flexShrink: 1, minWidth: 0 },
  message: { alignItems: 'center', gap: spacing.sm, padding: spacing.xl },
  body: { ...typography.body, color: colors.text, textAlign: 'center' },
  button: {
    alignSelf: 'center',
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.surface,
  },
  buttonText: { ...typography.body, fontWeight: '600', color: colors.accent },
  disabled: { opacity: 0.6 },
});
