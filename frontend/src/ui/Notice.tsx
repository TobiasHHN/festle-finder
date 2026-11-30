import React, { type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { MIN_TOUCH_TARGET, colors, focusRing, radii, spacing, typography } from '../features/map/theme';

export type NoticeVariant = 'info' | 'success' | 'error';

export interface NoticeProps {
  variant?: NoticeVariant;
  message: string;
  onDismiss?: () => void;
  /** Optional action (Button/Link) shown inside the notice. */
  action?: ReactNode;
  testID?: string;
}

const tone: Record<NoticeVariant, { bg: string; fg: string; bar: string }> = {
  info: { bg: colors.infoSoft, fg: colors.text, bar: colors.accent },
  success: { bg: colors.successSoft, fg: colors.success, bar: colors.success },
  error: { bg: colors.dangerSoft, fg: colors.danger, bar: colors.danger },
};

export function Notice({ variant = 'info', message, onDismiss, action, testID }: NoticeProps) {
  const t = tone[variant];
  return (
    <View
      role={variant === 'error' ? 'alert' : 'status'}
      aria-live={variant === 'error' ? 'assertive' : 'polite'}
      testID={testID}
      style={[styles.box, { backgroundColor: t.bg, borderLeftColor: t.bar }]}
    >
      <View style={styles.body}>
        <Text style={[styles.text, { color: t.fg }]}>{message}</Text>
        {action}
      </View>
      {onDismiss ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Hinweis schließen"
          onPress={onDismiss}
          style={({ hovered, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => [
            styles.close,
            hovered && { backgroundColor: colors.hover },
            focusRing(!!focused),
          ]}
        >
          <Text style={[styles.closeText, { color: t.fg }]} aria-hidden>
            ✕
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    borderLeftWidth: 4,
    overflow: 'hidden',
  },
  body: { flex: 1, minWidth: 0, gap: spacing.sm, alignItems: 'flex-start' },
  text: { ...typography.body, alignSelf: 'stretch' },
  close: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
    marginVertical: -spacing.md,
    marginRight: -spacing.md,
  },
  closeText: { ...typography.title },
});
