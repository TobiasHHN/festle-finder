import { useRouter } from 'expo-router';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useAuth } from '../features/auth/AuthProvider';
import { colors, radii, spacing, typography } from '../features/map/theme';
import { Button } from './Button';
import { Screen } from './Screen';

export function SessionExpired({ pool, standalone = false }: { pool: 'user' | 'admin'; standalone?: boolean }) {
  const { signIn } = useAuth();
  const router = useRouter();
  const onPress = () => {
    if (pool === 'admin') router.replace('/admin/login');
    else void signIn('user');
  };
  const box = (
    <View role="alert" style={styles.box}>
      <Text role="heading" aria-level={2} style={styles.title}>
        Sitzung abgelaufen
      </Text>
      <Text style={styles.text}>Bitte melde dich erneut an, um fortzufahren.</Text>
      <Button label="Erneut anmelden" onPress={onPress} />
    </View>
  );
  return standalone ? <Screen>{box}</Screen> : box;
}

const styles = StyleSheet.create({
  box: {
    gap: spacing.md,
    alignItems: 'flex-start',
    padding: spacing.xl,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  title: { ...typography.h2, color: colors.text },
  text: { ...typography.body, color: colors.muted },
});
