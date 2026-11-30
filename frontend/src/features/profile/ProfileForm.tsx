import React, { useRef, useState } from 'react';
import { StyleSheet, Text, TextInput } from 'react-native';

import { ApiError } from '../../api/errors';
import type { ProfileInput } from '../../api/types';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Notice } from '../../ui/Notice';
import { TextField } from '../../ui/TextField';
import { colors, typography } from '../map/theme';
import { validateProfile } from './validate';

export function ProfileForm({ onSubmit }: { onSubmit: (input: ProfileInput) => Promise<void> }) {
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [errors, setErrors] = useState<{ firstName?: string; lastName?: string }>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const firstRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const lastRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  async function submit() {
    if (busy.current) return;
    setServerError(null);
    const errs = validateProfile({ firstName, lastName });
    setErrors(errs);
    if (errs.firstName) {
      firstRef.current?.focus();
      return;
    }
    if (errs.lastName) {
      lastRef.current?.focus();
      return;
    }
    busy.current = true;
    setSaving(true);
    try {
      await onSubmit({ firstName: firstName.trim(), lastName: lastName.trim() });
    } catch (e) {
      setServerError(e instanceof ApiError && e.message ? e.message : 'Das Profil konnte nicht gespeichert werden. Bitte versuche es erneut.');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <Card>
      <Text style={styles.intro}>Bevor es losgeht, sag uns kurz, wie du heißt. Dein Name ist für Veranstalter und Admins sichtbar.</Text>
      {serverError ? <Notice variant="error" message={serverError} testID="profile-server-error" /> : null}
      <TextField
        ref={firstRef}
        label="Vorname"
        testID="profile-first-name"
        value={firstName}
        onChangeText={setFirstName}
        error={errors.firstName}
        autoComplete="given-name"
        placeholder="Ada…"
        spellCheck={false}
        maxLength={50}
        editable={!saving}
      />
      <TextField
        ref={lastRef}
        label="Nachname"
        testID="profile-last-name"
        value={lastName}
        onChangeText={setLastName}
        error={errors.lastName}
        autoComplete="family-name"
        placeholder="Lovelace…"
        spellCheck={false}
        maxLength={50}
        editable={!saving}
      />
      <Button label="Profil speichern" onPress={submit} loading={saving} testID="profile-submit" />
    </Card>
  );
}

const styles = StyleSheet.create({
  intro: { ...typography.body, color: colors.muted },
});
