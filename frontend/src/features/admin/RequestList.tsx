import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { approveOrganizerRequest, rejectOrganizerRequest } from '../../api/client';
import { ApiError } from '../../api/errors';
import type { OrganizerRequest, OrganizerRequestStatus } from '../../api/types';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Chip } from '../../ui/Chip';
import { formatDate } from '../../ui/format';
import { Loading } from '../../ui/Loading';
import { TextLink } from '../../ui/TextLink';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { isUnauthorized } from '../../ui/errors';
import { Notice, type NoticeVariant } from '../../ui/Notice';
import { SessionExpired } from '../../ui/SessionExpired';
import { colors, spacing, typography } from '../map/theme';
import { useOrganizerRequests } from './useOrganizerRequests';

const FILTERS: { value: OrganizerRequestStatus; label: string }[] = [
  { value: 'pending', label: 'Offen' },
  { value: 'approved', label: 'Freigegeben' },
  { value: 'rejected', label: 'Abgelehnt' },
];

const EMPTY_TEXT: Record<OrganizerRequestStatus, string> = {
  pending: 'Keine offenen Anfragen',
  approved: 'Keine freigegebenen Anfragen',
  rejected: 'Keine abgelehnten Anfragen',
};

const STATUS_LABEL = Object.fromEntries(FILTERS.map((f) => [f.value, f.label])) as Record<OrganizerRequestStatus, string>;

type Action = 'approve' | 'reject';
type Pending = { action: Action; req: OrganizerRequest };
type Msg = { variant: NoticeVariant; message: string };

const formatOptionalDate = (iso: string | null): string => (iso ? formatDate(iso) : '–');

export function RequestList() {
  const [status, setStatus] = useState<OrganizerRequestStatus>('pending');
  const { state, loadMore, loadingMore, loadMoreFailed, removeItem, reload } = useOrganizerRequests(status);
  const [confirm, setConfirm] = useState<Pending | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<Action | null>(null);
  const [notice, setNotice] = useState<Msg | null>(null);
  const [expired, setExpired] = useState(false);

  if (expired || (state.status === 'error' && state.unauthorized)) {
    return <SessionExpired pool="admin" />;
  }

  const changeStatus = (s: OrganizerRequestStatus) => {
    if (s === status) return;
    setNotice(null);
    setStatus(s);
  };

  const run = async () => {
    if (!confirm || busyId) return;
    const { action, req } = confirm;
    setBusyId(req.userId);
    setBusyAction(action);
    try {
      if (action === 'approve') await approveOrganizerRequest(req.userId);
      else await rejectOrganizerRequest(req.userId);
      removeItem(req.userId);
      setNotice({ variant: 'success', message: action === 'approve' ? 'Freigegeben' : 'Abgelehnt' });
    } catch (e) {
      if (isUnauthorized(e)) {
        setExpired(true);
      } else if (e instanceof ApiError && e.status === 409 && e.code === 'REQUEST_NOT_PENDING') {
        removeItem(req.userId);
        setNotice({ variant: 'info', message: 'Wurde bereits entschieden' });
      } else if (e instanceof ApiError && e.status === 404) {
        setNotice({ variant: 'error', message: 'Benutzer oder Anfrage nicht gefunden' });
      } else {
        setNotice({ variant: 'error', message: 'Fehler, bitte erneut versuchen' });
      }
    } finally {
      setBusyId(null);
      setBusyAction(null);
      setConfirm(null);
    }
  };

  return (
    <View style={styles.root}>
      <View role="radiogroup" aria-label="Status filtern" style={styles.filter}>
        {FILTERS.map((f) => {
          const selected = f.value === status;
          return (
            <Chip key={f.value} label={f.label} selected={selected} onPress={() => changeStatus(f.value)} />
          );
        })}
      </View>

      {notice ? (
        <Notice variant={notice.variant} message={notice.message} onDismiss={() => setNotice(null)} testID="request-notice" />
      ) : null}

      {state.status === 'loading' ? (
        <Loading />
      ) : state.status === 'error' ? (
        <View style={styles.stack}>
          <Notice variant="error" message="Die Anfragen konnten nicht geladen werden." />
          <Button label="Erneut versuchen" variant="secondary" onPress={reload} />
        </View>
      ) : state.items.length === 0 ? (
        <Text style={styles.muted}>{EMPTY_TEXT[status]}</Text>
      ) : (
        <View style={styles.stack}>
          {state.items.map((r) => (
            <RequestCard
              key={r.userId}
              req={r}
              busyAction={busyId === r.userId ? busyAction : null}
              locked={busyId !== null}
              onApprove={() => setConfirm({ action: 'approve', req: r })}
              onReject={() => setConfirm({ action: 'reject', req: r })}
            />
          ))}
          {loadMoreFailed ? <Notice variant="error" message="Weitere Anfragen konnten nicht geladen werden." /> : null}
          {state.nextCursor ? (
            <Button label="Mehr laden" variant="secondary" loading={loadingMore} onPress={loadMore} />
          ) : null}
        </View>
      )}

      <ConfirmDialog
        visible={confirm !== null}
        title={confirm?.action === 'approve' ? 'Anfrage freigeben?' : 'Anfrage ablehnen?'}
        message={
          confirm
            ? confirm.action === 'approve'
              ? `Soll die Anfrage von „${confirm.req.displayName}“ freigegeben werden?`
              : `Soll die Anfrage von „${confirm.req.displayName}“ abgelehnt werden?`
            : ''
        }
        confirmLabel={confirm?.action === 'approve' ? 'Freigeben' : 'Ablehnen'}
        destructive={confirm?.action === 'reject'}
        busy={busyId !== null}
        onConfirm={() => void run()}
        onCancel={() => {
          if (!busyId) setConfirm(null);
        }}
      />
    </View>
  );
}

function RequestCard({
  req,
  busyAction,
  locked,
  onApprove,
  onReject,
}: {
  req: OrganizerRequest;
  busyAction: Action | null;
  locked: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  return (
    <Card testID={`request-${req.userId}`} style={styles.card}>
      <Text role="heading" aria-level={3} style={styles.name}>
        {req.displayName}
      </Text>
      <View>
        {req.contact.includes('@') && !/\s/.test(req.contact) ? (
          <TextLink href={`mailto:${req.contact}` as never}>{req.contact}</TextLink>
        ) : (
          <Text selectable style={styles.body}>
            {req.contact}
          </Text>
        )}
      </View>
      {req.note ? <Text style={styles.body}>{req.note}</Text> : null}
      <Text style={styles.meta}>Angefragt am {formatOptionalDate(req.createdAt)}</Text>
      {req.status === 'pending' ? (
        <View style={styles.actions}>
          <Button
            label="Freigeben"
            accessibilityLabel={`${req.displayName} freigeben`}
            loading={busyAction === 'approve'}
            disabled={locked && busyAction !== 'approve'}
            onPress={onApprove}
          />
          <Button
            label="Ablehnen"
            accessibilityLabel={`${req.displayName} ablehnen`}
            variant="secondary"
            loading={busyAction === 'reject'}
            disabled={locked && busyAction !== 'reject'}
            onPress={onReject}
          />
        </View>
      ) : (
        <Text style={styles.meta}>
          {STATUS_LABEL[req.status]} · Entschieden am {formatOptionalDate(req.decidedAt)}
        </Text>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  root: { gap: spacing.md },
  stack: { gap: spacing.md },
  filter: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  muted: { ...typography.body, color: colors.muted },
  card: { gap: spacing.sm },
  name: { ...typography.title, color: colors.text },
  body: { ...typography.body, color: colors.text },
  meta: { ...typography.meta, color: colors.muted },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs },
});
