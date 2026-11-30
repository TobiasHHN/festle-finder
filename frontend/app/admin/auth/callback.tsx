import { router, useLocalSearchParams } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useAuth } from '../../../src/features/auth/AuthProvider';
import { AuthCallbackError, completeSignIn } from '../../../src/features/auth/pkce';
import { adminSession } from '../../../src/features/auth/session';

function reasonFor(err: unknown): string {
  if (err instanceof AuthCallbackError) {
    switch (err.code) {
      case 'state_mismatch':
        return 'Die Anmeldung konnte nicht bestätigt werden.';
      case 'missing_code':
        return 'Es wurde kein Anmeldecode übermittelt.';
      case 'provider_error':
        return 'Der Anmeldedienst hat die Anmeldung abgelehnt.';
      case 'no_pending_request':
        return 'Es gibt keine offene Anmeldung. Bitte erneut anmelden.';
    }
  }
  return 'Bei der Anmeldung ist ein Fehler aufgetreten.';
}

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

export default function AdminAuthCallback() {
  const params = useLocalSearchParams<{ code?: string; state?: string; error?: string }>();
  const { signIn } = useAuth();
  const [reason, setReason] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    completeSignIn('admin', {
      code: first(params.code),
      state: first(params.state),
      error: first(params.error),
    })
      .then((tokens) => {
        adminSession.setTokens(tokens);
        router.replace('/admin/login');
      })
      .catch((err: unknown) => setReason(reasonFor(err)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (reason === null) {
    return (
      <View style={styles.container}>
        <Text>Anmeldung läuft …</Text>
      </View>
    );
  }
  return (
    <View style={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        Anmeldung fehlgeschlagen
      </Text>
      <Text>{reason}</Text>
      <Pressable accessibilityRole="button" style={styles.button} onPress={() => void signIn('admin')}>
        <Text style={styles.buttonText}>Erneut anmelden</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  title: { fontSize: 24, fontWeight: '700', textAlign: 'center' },
  button: { backgroundColor: '#1f6feb', paddingVertical: 10, paddingHorizontal: 20, borderRadius: 8 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
