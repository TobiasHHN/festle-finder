import { Redirect } from 'expo-router';
import React from 'react';
import { StyleSheet, Text } from 'react-native';

import { useAuth } from '../../src/features/auth/AuthProvider';
import { colors, typography } from '../../src/features/map/theme';
import { Button } from '../../src/ui/Button';
import { Card } from '../../src/ui/Card';
import { Heading, Screen } from '../../src/ui/Screen';

export default function AdminLogin() {
  const { admin, signIn } = useAuth();
  if (admin.status !== 'signedOut') return <Redirect href="/admin" />;
  return (
    <Screen title="Admin-Anmeldung">
      <Heading>Admin-Anmeldung</Heading>
      <Card>
        <Text style={styles.hint}>Für die Anmeldung ist eine Authenticator-App (MFA) erforderlich.</Text>
        <Button label="Als Admin anmelden" onPress={() => void signIn('admin')} />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hint: { ...typography.body, color: colors.muted },
});
