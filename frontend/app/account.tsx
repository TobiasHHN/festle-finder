import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { getMe } from '../src/api/client';
import { useAuth } from '../src/features/auth/AuthProvider';
import { useRole } from '../src/features/auth/useRole';
import { MIN_TOUCH_TARGET, colors, focusRing, radii, spacing, typography } from '../src/features/map/theme';
import OrganizerStatus from '../src/features/organizer/OrganizerStatus';
import { ProfileForm } from '../src/features/profile/ProfileForm';
import { useProfile } from '../src/features/profile/useProfile';
import { Button } from '../src/ui/Button';
import { Card } from '../src/ui/Card';
import { Loading } from '../src/ui/Loading';
import { Notice } from '../src/ui/Notice';
import { Heading, Screen } from '../src/ui/Screen';
import { SessionExpired } from '../src/ui/SessionExpired';

type Me = { sub: string; groups: string[] };

function TechnicalDetails() {
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [me, setMe] = useState<Me | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open || me) return;
    let cancelled = false;
    getMe().then(
      (m) => {
        if (!cancelled) setMe(m);
      },
      () => {
        if (!cancelled) setFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open, me]);

  return (
    <Card>
      <Pressable
        accessibilityRole="button"
        aria-expanded={open}
        onPress={() => setOpen((o) => !o)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[styles.toggle, focusRing(focused)]}
      >
        <Text style={styles.cardTitle}>Technische Details</Text>
        <Text style={styles.muted} aria-hidden importantForAccessibility="no">
          {open ? '▴' : '▾'}
        </Text>
      </Pressable>
      {open ? (
        failed ? (
          <Text style={styles.muted}>Details konnten nicht geladen werden.</Text>
        ) : me ? (
          <View style={styles.details}>
            <Text selectable style={styles.muted}>{`Benutzer-ID: ${me.sub}`}</Text>
            <Text style={styles.muted}>{`Gruppen: ${me.groups.length ? me.groups.join(', ') : 'keine'}`}</Text>
          </View>
        ) : (
          <Loading />
        )
      ) : null}
    </Card>
  );
}

function SignedIn() {
  const { signOut } = useAuth();
  const { state, create, reload } = useProfile();
  const { role } = useRole();

  if (state.status === 'loading') {
    return (
      <Screen title="Mein Konto">
        <Heading>Mein Konto</Heading>
        <Loading />
      </Screen>
    );
  }
  if (state.status === 'missing') {
    return (
      <Screen title="Profil anlegen">
        <Heading>Profil anlegen</Heading>
        <ProfileForm onSubmit={create} />
        <Button label="Abmelden" variant="ghost" onPress={() => signOut('user')} />
      </Screen>
    );
  }
  if (state.status === 'error') {
    if (state.unauthorized) {
      return (
        <Screen title="Mein Konto">
          <Heading>Mein Konto</Heading>
          <SessionExpired pool="user" />
        </Screen>
      );
    }
    return (
      <Screen title="Mein Konto">
        <Heading>Mein Konto</Heading>
        <Notice variant="error" message="Das Konto konnte nicht geladen werden." />
        <Button label="Erneut versuchen" variant="secondary" onPress={reload} />
      </Screen>
    );
  }

  const { firstName, lastName } = state.profile;
  return (
    <Screen title="Mein Konto" back={{ href: '/', label: 'Zur Übersicht' }}>
      <Heading>Mein Konto</Heading>
      <Card>
        <Text style={styles.greeting}>{`Hallo ${firstName} ${lastName}`}</Text>
        <Text style={styles.muted}>{`Rolle: ${role === 'creator' ? 'Veranstalter' : 'Besucher'}`}</Text>
      </Card>
      <OrganizerStatus />
      <TechnicalDetails />
      <Button label="Abmelden" variant="secondary" onPress={() => signOut('user')} />
    </Screen>
  );
}

export default function Account() {
  const { user, signIn } = useAuth();
  if (user.status === 'signedOut') {
    return (
      <Screen title="Mein Konto" back={{ href: '/', label: 'Zur Übersicht' }}>
        <Heading>Mein Konto</Heading>
        <Card>
          <Text style={styles.muted}>Nicht angemeldet</Text>
          <Text style={styles.muted}>Melde dich an, um dein Profil zu sehen und Veranstalter zu werden.</Text>
          <Button label="Anmelden" onPress={() => void signIn('user')} />
        </Card>
      </Screen>
    );
  }
  return <SignedIn />;
}

const styles = StyleSheet.create({
  cardTitle: { ...typography.h2, color: colors.text },
  greeting: { ...typography.title, color: colors.text },
  muted: { ...typography.body, color: colors.muted },
  toggle: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radii.md,
  },
  details: { gap: spacing.xs },
});
