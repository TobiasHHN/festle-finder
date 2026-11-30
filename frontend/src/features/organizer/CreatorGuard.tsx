import React from 'react';
import { StyleSheet, Text } from 'react-native';

import { useAuth } from '../auth/AuthProvider';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { LinkButton } from '../../ui/LinkButton';
import { Loading } from '../../ui/Loading';
import { Notice } from '../../ui/Notice';
import { Heading, Screen } from '../../ui/Screen';
import { SessionExpired } from '../../ui/SessionExpired';
import { TextLink } from '../../ui/TextLink';
import { useRole } from '../auth/useRole';
import { colors, typography } from '../map/theme';

/** Renders children only for creators; no organizer API call happens otherwise. */
export function CreatorGuard({
  children,
  title = 'Meine Veranstaltungen',
}: {
  children: React.ReactNode;
  title?: string;
}) {
  const { status, role, unauthorized, reload } = useRole();
  const { signIn } = useAuth();

  if (status === 'ready' && role === 'creator') return <>{children}</>;

  let body: React.ReactNode;
  if (status === 'loading') {
    body = <Loading />;
  } else if (status === 'error') {
    body = unauthorized ? (
      <SessionExpired pool="user" />
    ) : (
      <>
        <Notice variant="error" message="Dein Konto konnte nicht geladen werden." />
        <Button label="Erneut versuchen" variant="secondary" onPress={reload} />
      </>
    );
  } else if (status === 'signedOut') {
    body = (
      <Card title="Nur für freigeschaltete Veranstalter">
        <Text style={styles.muted}>Melde dich an, um deine Veranstaltungen zu verwalten.</Text>
        <Button label="Anmelden" onPress={() => void signIn('user')} />
      </Card>
    );
  } else {
    body = (
      <Card title="Nur für freigeschaltete Veranstalter">
        <Text style={styles.muted}>
          Dieser Bereich steht erst nach der Freischaltung durch einen Admin zur Verfügung.
        </Text>
        <LinkButton href="/organizer/request" label="Veranstalter werden" />
        <TextLink href="/account">Zum Konto</TextLink>
      </Card>
    );
  }
  return (
    <Screen title={title} back={{ href: '/account', label: 'Zum Konto' }}>
      <Heading>{title}</Heading>
      {body}
    </Screen>
  );
}

const styles = StyleSheet.create({
  muted: { ...typography.body, color: colors.muted },
});
