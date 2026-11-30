import React from 'react';
import { StyleSheet, Text } from 'react-native';

import { useAuth } from '../../src/features/auth/AuthProvider';
import { colors, typography } from '../../src/features/map/theme';
import { RequestForm } from '../../src/features/organizer/RequestForm';
import { Button } from '../../src/ui/Button';
import { Heading, Screen } from '../../src/ui/Screen';

const TITLE = 'Veranstalter werden';

export default function OrganizerRequestRoute() {
  const { user, signIn } = useAuth();
  if (user.status !== 'signedIn') {
    return (
      <Screen title={TITLE} back={{ href: '/account', label: 'Zum Konto' }}>
        <Heading>{TITLE}</Heading>
        <Text style={styles.text}>Bitte melde dich an, um eine Anfrage zu stellen.</Text>
        <Button label="Anmelden" onPress={() => void signIn('user')} />
      </Screen>
    );
  }
  return (
    <Screen title={TITLE} back={{ href: '/account', label: 'Zurück zum Konto' }}>
      <Heading>{TITLE}</Heading>
      <RequestForm />
    </Screen>
  );
}

const styles = StyleSheet.create({
  text: { ...typography.body, color: colors.muted },
});
