import React, { useEffect, useRef } from 'react';
import { Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radii, spacing, typography } from '../features/map/theme';
import { Button } from './Button';

export interface ConfirmDialogProps {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  /** Danger-coloured confirm button. */
  destructive?: boolean;
  /** Confirm in progress: spinner on confirm, cancel disabled. */
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  visible,
  title,
  message,
  confirmLabel,
  cancelLabel = 'Abbrechen',
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const cardRef = useRef<React.ComponentRef<typeof View>>(null);
  const cancelRef = useRef<React.ComponentRef<typeof Pressable>>(null);
  useEffect(() => {
    // Web: move focus into the dialog so keyboard users land on it.
    if (!visible || Platform.OS !== 'web') return undefined;
    const previous = typeof document !== 'undefined' ? (document.activeElement as { focus?: () => void } | null) : null;
    const target = (destructive ? cancelRef.current : cardRef.current) ?? cardRef.current;
    (target as unknown as { focus?: () => void } | null)?.focus?.();
    // Return focus to the element that opened the dialog.
    return () => previous?.focus?.();
  }, [visible, destructive]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={busy ? undefined : onCancel}>
      <View style={styles.backdrop}>
        <View
          ref={cardRef}
          role="alertdialog"
          aria-modal
          aria-label={title}
          aria-describedby="confirm-dialog-message"
          accessibilityViewIsModal
          tabIndex={-1}
          style={styles.card}
        >
          <Text role="heading" aria-level={2} style={styles.title}>
            {title}
          </Text>
          <Text nativeID="confirm-dialog-message" style={styles.message}>{message}</Text>
          <View style={styles.actions}>
            <Button ref={cancelRef} label={cancelLabel} variant="secondary" onPress={onCancel} disabled={busy} />
            <Button
              label={confirmLabel}
              variant={destructive ? 'danger' : 'primary'}
              onPress={onConfirm}
              loading={busy}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
    backgroundColor: 'rgba(26,26,31,0.5)',
  },
  card: {
    width: '100%',
    maxWidth: 440,
    gap: spacing.md,
    padding: spacing.xl,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  title: { ...typography.h2, color: colors.text },
  message: { ...typography.body, color: colors.muted },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
});
