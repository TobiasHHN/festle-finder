import React from 'react';
import { StyleSheet, Text, View, type ViewStyle } from 'react-native';

import { colors, radii, spacing, typography } from '../features/map/theme';

export interface CardProps {
  children?: React.ReactNode;
  /** Rendered as a level-2 heading. */
  title?: string;
  tone?: 'default' | 'muted';
  testID?: string;
  style?: ViewStyle;
}

export function Card({ children, title, tone = 'default', testID, style }: CardProps) {
  return (
    <View testID={testID} style={[styles.card, tone === 'muted' && styles.muted, style]}>
      {title ? (
        <Text role="heading" aria-level={2} style={styles.title}>
          {title}
        </Text>
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  muted: { backgroundColor: colors.background },
  title: { ...typography.h2, color: colors.text },
});
