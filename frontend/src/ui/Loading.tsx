import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { colors, spacing, typography } from '../features/map/theme';

export function Loading({ label = 'Lädt …', testID }: { label?: string; testID?: string }) {
  return (
    <View role="status" aria-live="polite" testID={testID} style={styles.row}>
      <ActivityIndicator color={colors.accent} />
      <Text style={styles.text}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  text: { ...typography.body, color: colors.muted },
});
