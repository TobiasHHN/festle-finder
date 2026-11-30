import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View, type TextStyle } from 'react-native';

import { getAdminMe } from '../../api/client';
import { Button } from '../../ui/Button';
import { isUnauthorized } from '../../ui/errors';
import { Notice } from '../../ui/Notice';
import { Heading, Screen } from '../../ui/Screen';
import { SessionExpired } from '../../ui/SessionExpired';
import { TextLink } from '../../ui/TextLink';
import { useAuth } from '../auth/AuthProvider';
import { colors, spacing, typography } from '../map/theme';

type State = { status: 'loading' } | { status: 'ready'; sub: string } | { status: 'error' } | { status: 'expired' };

export function AdminDashboard({ requests }: { requests?: React.ReactNode }) {
  const { signOut } = useAuth();
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    getAdminMe()
      .then((m) => {
        if (!cancelled) setState({ status: 'ready', sub: m.sub });
      })
      .catch((e: unknown) => {
        if (!cancelled) setState(isUnauthorized(e) ? { status: 'expired' } : { status: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (state.status === 'expired') {
    return <SessionExpired pool="admin" standalone />;
  }

  return (
    <Screen testID="admin-dashboard" title="Administration">
      <View style={styles.header}>
        <View style={styles.headingBox}>
          <Heading>Administration</Heading>
        </View>
        <Button label="Abmelden" variant="secondary" size="sm" onPress={() => void signOut('admin')} />
      </View>
      <TextLink href="/">Zur Veranstaltungsübersicht</TextLink>

      {state.status === 'error' ? <Notice variant="error" message="Das Admin-Konto konnte nicht geladen werden." /> : null}

      <View style={styles.section}>
        <Text role="heading" aria-level={2} style={styles.title}>
          Veranstaltungen moderieren
        </Text>
        <Text style={styles.hint}>Veranstaltungen werden auf ihrer Detailseite gelöscht.</Text>
      </View>

      <View style={styles.section}>
        <Text role="heading" aria-level={2} style={styles.title}>
          Veranstalter-Anfragen
        </Text>
        {requests}
      </View>

      {state.status === 'ready' ? (
        <Text selectable style={styles.meta}>{`Admin-ID: ${state.sub}`}</Text>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  headingBox: { flexShrink: 1 },
  meta: { ...typography.meta, color: colors.muted, ...({ overflowWrap: 'anywhere' } as TextStyle) },
  section: { gap: spacing.md },
  title: { ...typography.h2, color: colors.text },
  hint: { ...typography.body, color: colors.muted },
});
