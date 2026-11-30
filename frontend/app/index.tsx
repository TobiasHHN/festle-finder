import { Link, router, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { getConfig } from '../src/config';
import { useAuth } from '../src/features/auth/AuthProvider';
import { useRole } from '../src/features/auth/useRole';
import { SearchScreen } from '../src/features/map/SearchScreen';
import { MIN_TOUCH_TARGET, colors, spacing, typography } from '../src/features/map/theme';
import { Button } from '../src/ui/Button';
import { LinkButton } from '../src/ui/LinkButton';
import { Notice } from '../src/ui/Notice';

function useMocks(): boolean {
  try {
    return getConfig().useMocks;
  } catch {
    return false;
  }
}

function SignInArea() {
  const { user, signIn, signOut } = useAuth();
  const { role } = useRole();
  const mocks = useMocks();

  if (user.status === 'signedIn') {
    return (
      <View style={styles.area}>
        <LinkButton href="/account" label="Mein Konto" variant="secondary" size="sm" />
        {role === 'creator' ? (
          <LinkButton href="/organizer/events" label="Meine Veranstaltungen" variant="secondary" size="sm" />
        ) : null}
        <Button label="Abmelden" variant="ghost" size="sm" onPress={() => signOut('user')} />
      </View>
    );
  }
  if (mocks) {
    return (
      <View style={styles.area}>
        <Button label="Als Besucher" variant="secondary" size="sm" onPress={() => void signIn('user', 'viewer')} />
        <Button label="Als Veranstalter" variant="secondary" size="sm" onPress={() => void signIn('user', 'creator')} />
        <Button label="Als Admin" variant="secondary" size="sm" onPress={() => void signIn('user', 'admin')} />
      </View>
    );
  }
  return (
    <View style={styles.area}>
      <Button label="Anmelden" size="sm" onPress={() => void signIn('user')} />
    </View>
  );
}

export default function Index() {
  const { notice } = useLocalSearchParams<{ notice?: string }>();
  const [dismissed, setDismissed] = useState(false);
  const showDeleted = notice === 'event-deleted' && !dismissed;

  const dismiss = () => {
    setDismissed(true);
    router.setParams({ notice: undefined });
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text role="heading" aria-level={1} style={styles.srOnly}>
          Party Radar – Veranstaltungen in deiner Nähe
        </Text>
        <Link href="/" asChild>
          <Pressable role="link" accessibilityLabel="Party Radar, zur Startseite" style={styles.brandLink}>
            <Text style={styles.brand} {...({ translate: 'no' } as object)}>
              Party Radar
            </Text>
          </Pressable>
        </Link>
        <SignInArea />
      </View>
      {showDeleted ? (
        <View style={styles.notice}>
          <Notice variant="success" message="Veranstaltung entfernt" onDismiss={dismiss} testID="notice-event-deleted" />
        </View>
      ) : null}
      <View role="main" style={styles.main}>
        <SearchScreen />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, minHeight: 0, backgroundColor: colors.background },
  main: { flex: 1, minHeight: 0 },
  notice: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  brand: { ...typography.title, color: colors.accent },
  srOnly: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 },
  brandLink: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center' },
  area: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
});
