import React, { useEffect } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View, type TextStyle } from 'react-native';

import { colors, spacing, typography } from '../features/map/theme';
import { TextLink } from './TextLink';

export interface ScreenProps {
  children: React.ReactNode;
  testID?: string;
  /** Link shown top left, rendered as "← label". */
  back?: { href: string; label: string };
  /** Sets document.title to "<title> · Party Radar" on web. */
  title?: string;
}

/** Page container: scrollable, centered column (max 720), neutral background. */
export function Screen({ children, testID, back, title }: ScreenProps) {
  useEffect(() => {
    if (title && Platform.OS === 'web' && typeof document !== 'undefined') document.title = `${title} · Party Radar`;
  }, [title]);
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" testID={testID}>
      <View role="main" style={styles.column}>
        {back ? <TextLink href={back.href as never}>{`← ${back.label}`}</TextLink> : null}
        {children}
      </View>
    </ScrollView>
  );
}

export function Heading({ children, level = 1 }: { children: string; level?: 1 | 2 | 3 }) {
  return (
    <Text role="heading" aria-level={level} style={styles.heading}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, padding: spacing.lg, paddingBottom: spacing.xxl },
  column: { width: '100%', maxWidth: 720, alignSelf: 'center', gap: spacing.lg },
  heading: { ...typography.h1, color: colors.text, ...({ textWrap: 'balance' } as TextStyle) },
});
