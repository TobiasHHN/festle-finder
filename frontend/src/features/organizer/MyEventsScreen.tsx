import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { deleteEvent } from '../../api/client';
import { ApiError } from '../../api/errors';
import type { OrganizerEvent } from '../../api/types';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { LinkButton } from '../../ui/LinkButton';
import { Loading } from '../../ui/Loading';
import { Notice } from '../../ui/Notice';
import { Heading, Screen } from '../../ui/Screen';
import { SessionExpired } from '../../ui/SessionExpired';
import { formatDateTime } from '../../ui/format';
import { colors, radii, spacing, typography } from '../map/theme';
import { statusLabel, type StatusKind } from './statusLabel';
import { useMyEvents } from './useMyEvents';

type Msg = { variant: 'success' | 'error'; message: string };

const BADGE: Record<StatusKind, { bg: string; fg: string }> = {
  published: { bg: colors.accentSoft, fg: colors.text },
  past: { bg: colors.disabledBg, fg: colors.muted },
  deleted: { bg: colors.dangerSoft, fg: colors.danger },
};

function Row({ event, onDelete }: { event: OrganizerEvent; onDelete: (e: OrganizerEvent) => void }) {
  const label = statusLabel(event, new Date());
  const badge = BADGE[label.kind];
  return (
    <Card style={styles.card} testID={`event-row-${event.id}`}>
      <Text style={styles.title}>{event.title}</Text>
      <Text style={styles.muted}>{`${formatDateTime(event.startsAt)} · ${event.address.city}`}</Text>
      <View style={[styles.badge, { backgroundColor: badge.bg }]}>
        <Text style={[styles.badgeText, { color: badge.fg }]}>{label.text}</Text>
      </View>
      {event.status === 'published' ? (
        <View style={styles.actions}>
          <LinkButton href={`/events/${event.id}`} label="Ansehen" variant="secondary" size="sm" accessibilityLabel={`Ansehen: ${event.title}`} />
          <LinkButton href={`/organizer/events/${event.id}/edit`} label="Bearbeiten" variant="secondary" size="sm" accessibilityLabel={`Bearbeiten: ${event.title}`} />
          <Button label="Löschen" variant="danger-ghost" size="sm" accessibilityLabel={`Löschen: ${event.title}`} onPress={() => onDelete(event)} />
        </View>
      ) : null}
    </Card>
  );
}

export function MyEventsScreen() {
  const { state, loadingMore, moreFailed, loadMore, remove, reload } = useMyEvents();
  const [pending, setPending] = useState<OrganizerEvent | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [expired, setExpired] = useState(false);

  const confirmDelete = async () => {
    if (!pending) return;
    const ev = pending;
    setBusy(true);
    try {
      await deleteEvent(ev.id);
      remove(ev.id);
      setMsg({ variant: 'success', message: 'Veranstaltung gelöscht' });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setExpired(true);
      else if (e instanceof ApiError && e.status === 404) {
        remove(ev.id);
        setMsg({ variant: 'error', message: 'Die Veranstaltung existiert nicht mehr' });
      } else {
        setMsg({ variant: 'error', message: 'Löschen fehlgeschlagen, bitte erneut versuchen' });
      }
    } finally {
      setBusy(false);
      setPending(null);
    }
  };

  let body: React.ReactNode;
  if (expired || (state.status === 'error' && state.unauthorized)) {
    body = <SessionExpired pool="user" />;
  } else if (state.status === 'loading') {
    body = <Loading />;
  } else if (state.status === 'error') {
    body = (
      <>
        <Notice variant="error" message="Veranstaltungen konnten nicht geladen werden." />
        <Button label="Erneut versuchen" variant="secondary" onPress={reload} />
      </>
    );
  } else if (state.events.length === 0) {
    body = (
      <Card title="Noch keine Veranstaltungen">
        <Text style={styles.muted}>
          Lege deine erste Veranstaltung mit „Neue Veranstaltung“ an. Sie erscheint danach auf der Karte und in der Suche.
        </Text>
      </Card>
    );
  } else {
    body = (
      <>
        {state.events.map((e) => (
          <Row key={e.id} event={e} onDelete={setPending} />
        ))}
        {moreFailed ? <Notice variant="error" message="Weitere Veranstaltungen konnten nicht geladen werden." /> : null}
        {state.nextCursor ? (
          <Button label="Mehr laden" variant="secondary" loading={loadingMore} onPress={() => void loadMore()} />
        ) : null}
      </>
    );
  }

  return (
    <Screen title="Meine Veranstaltungen" back={{ href: '/account', label: 'Zum Konto' }}>
      <View style={styles.header}>
        <Heading>Meine Veranstaltungen</Heading>
        <LinkButton href="/organizer/events/new" label="Neue Veranstaltung" />
      </View>
      {msg ? <Notice variant={msg.variant} message={msg.message} onDismiss={() => setMsg(null)} /> : null}
      {body}
      <ConfirmDialog
        visible={pending !== null}
        title="Veranstaltung löschen?"
        message={`Veranstaltung „${pending?.title ?? ''}“ wirklich löschen? Bilder werden ebenfalls gelöscht.`}
        confirmLabel="Löschen"
        destructive
        busy={busy}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setPending(null)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  card: { gap: spacing.sm },
  title: { ...typography.title, color: colors.text },
  muted: { ...typography.body, color: colors.muted },
  badge: { alignSelf: 'flex-start', paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radii.pill },
  badgeText: { ...typography.body, fontWeight: '600' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
});
