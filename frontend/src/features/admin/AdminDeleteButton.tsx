import { router } from 'expo-router';
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { adminDeleteEvent } from '../../api/client';
import { ApiError } from '../../api/errors';
import { Button } from '../../ui/Button';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { Notice } from '../../ui/Notice';
import { SessionExpired } from '../../ui/SessionExpired';
import { isUnauthorized } from '../../ui/errors';
import { colors, spacing, typography } from '../map/theme';

export interface AdminDeleteButtonProps {
  eventId: string;
  title: string;
}

export function AdminDeleteButton({ eventId, title }: AdminDeleteButtonProps) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);

  const onConfirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await adminDeleteEvent(eventId);
      setConfirming(false);
      router.replace('/?notice=event-deleted');
    } catch (e) {
      setConfirming(false);
      if (isUnauthorized(e)) setExpired(true);
      else if (e instanceof ApiError && e.status === 404) {
        setError('Die Veranstaltung existiert nicht mehr');
      } else setError('Löschen fehlgeschlagen. Bitte erneut versuchen.');
    } finally {
      setBusy(false);
    }
  };

  if (expired) return <SessionExpired pool="admin" />;

  return (
    <View style={styles.bar}>
      <Text style={styles.label}>Moderation</Text>
      {error ? <Notice variant="error" message={error} onDismiss={() => setError(null)} /> : null}
      <Button
        label="Veranstaltung löschen (Admin)"
        variant="danger-ghost"
        size="sm"
        onPress={() => setConfirming(true)}
      />
      <ConfirmDialog
        visible={confirming}
        title="Veranstaltung löschen?"
        message={`Veranstaltung „${title}“ für alle Nutzer entfernen?`}
        confirmLabel="Löschen"
        destructive
        busy={busy}
        onConfirm={() => void onConfirm()}
        onCancel={() => setConfirming(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    gap: spacing.sm,
    alignItems: 'flex-start',
    paddingTop: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  label: { ...typography.meta, color: colors.muted, fontWeight: '600' },
});
