import { useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput } from 'react-native';

import { ApiError } from '../../api/errors';
import { createOrganizerRequest, getMyProfile } from '../../api/client';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Notice } from '../../ui/Notice';
import { SessionExpired } from '../../ui/SessionExpired';
import { TextField } from '../../ui/TextField';
import { TextLink } from '../../ui/TextLink';
import { isUnauthorized } from '../../ui/errors';
import { colors, spacing, typography } from '../map/theme';
import { validateRequest, type RequestErrors } from './validateRequest';

type Banner = { variant: 'info' | 'error'; message: string; toAccount?: boolean };

export function RequestForm() {
  const router = useRouter();
  const [displayName, setDisplayName] = useState('');
  const [contact, setContact] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<RequestErrors>({});
  const [banner, setBanner] = useState<Banner | null>(null);
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const touchedName = useRef(false);
  const nameRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const contactRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const noteRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    let cancelled = false;
    getMyProfile()
      .then((p) => {
        if (cancelled || touchedName.current) return;
        const full = `${p.firstName} ${p.lastName}`.trim();
        if (full) setDisplayName(full);
      })
      .catch(() => {
        // no profile (404) or unavailable: leave the field empty
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const onSubmit = async () => {
    if (submitting.current) return;
    const found = validateRequest({ displayName, contact, note });
    setErrors(found);
    if (found.displayName) return void nameRef.current?.focus();
    if (found.contact) return void contactRef.current?.focus();
    if (found.note) return void noteRef.current?.focus();

    submitting.current = true;
    setBusy(true);
    setBanner(null);
    try {
      const trimmedNote = note.trim();
      await createOrganizerRequest({
        displayName: displayName.trim(),
        contact: contact.trim(),
        ...(trimmedNote ? { note: trimmedNote } : {}),
      });
      router.replace('/account');
      return;
    } catch (e) {
      if (isUnauthorized(e)) setExpired(true);
      else if (e instanceof ApiError && e.status === 409 && e.code === 'REQUEST_PENDING')
        setBanner({ variant: 'info', message: 'Du hast bereits eine offene Anfrage.', toAccount: true });
      else if (e instanceof ApiError && e.status === 409 && e.code === 'ALREADY_APPROVED')
        setBanner({ variant: 'info', message: 'Du bist bereits als Veranstalter freigeschaltet.', toAccount: true });
      else if (e instanceof ApiError && e.status === 400)
        setBanner({ variant: 'error', message: e.message || 'Die Eingaben sind ungültig.' });
      else setBanner({ variant: 'error', message: 'Die Anfrage konnte nicht gesendet werden. Bitte versuche es erneut.' });
    }
    submitting.current = false;
    setBusy(false);
  };

  if (expired) return <SessionExpired pool="user" />;

  if (banner?.toAccount) {
    return (
      <Notice
        variant={banner.variant}
        message={banner.message}
        testID="request-notice"
        action={<TextLink href="/account">Zurück zum Konto</TextLink>}
      />
    );
  }

  return (
    <Card>
      <Text style={styles.intro}>
        Sende uns deine Kontaktdaten. Nach der Prüfung durch einen Admin kannst du eigene Veranstaltungen veröffentlichen.
      </Text>
      {banner ? <Notice variant={banner.variant} message={banner.message} testID="request-notice" /> : null}
      <TextField
        ref={nameRef}
        label="Anzeigename"
        testID="request-displayName"
        value={displayName}
        onChangeText={(v) => {
          touchedName.current = true;
          setDisplayName(v);
        }}
        error={errors.displayName}
        autoComplete="nickname"
        editable={!busy}
      />
      <TextField
        ref={contactRef}
        label="Kontakt-E-Mail"
        testID="request-contact"
        value={contact}
        onChangeText={setContact}
        error={errors.contact}
        keyboardType="email-address"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="name@beispiel.de…"
        editable={!busy}
      />
      <TextField
        ref={noteRef}
        label="Notiz (optional)"
        testID="request-note"
        value={note}
        onChangeText={setNote}
        error={errors.note}
        multiline
        maxLength={500}
        editable={!busy}
      />
      <Button label="Anfrage senden" onPress={onSubmit} loading={busy} testID="request-submit" />
    </Card>
  );
}

const styles = StyleSheet.create({
  intro: { ...typography.body, color: colors.muted, marginBottom: spacing.xs },
});
