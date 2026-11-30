import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { Notice } from '../../ui/Notice';
import { Heading, Screen } from '../../ui/Screen';
import { TextField } from '../../ui/TextField';
import { EVENT_TYPES, EVENT_TYPE_LABELS } from '../map/eventTypes';
import { colors, spacing, typography } from '../map/theme';
import { Chip } from '../../ui/Chip';
import DateTimeField from './DateTimeField';
import LocationPicker from './LocationPicker';
import { MAX_MENU, MAX_PRICES, validateForm, type FieldKey, type FormState } from './eventForm';

export interface ImagesSlotApi {
  imageKeys: string[];
  setImageKeys: (keys: string[]) => void;
}

export interface EventFormProps {
  mode: 'create' | 'edit';
  /** Baseline for dirty tracking; passing a new object resets both the fields and the baseline. */
  initial: FormState;
  title: string;
  onSubmit: (state: FormState) => Promise<void>;
  submitLabel?: string;
  serverError?: string | null;
  notice?: React.ReactNode;
  /** Node, or render function receiving the current image keys and a setter. */
  imagesSlot?: React.ReactNode | ((api: ImagesSlotApi) => React.ReactNode);
  onBack: () => void;
}

type Input = { focus?: () => void };

function parseCoord(v: string, max: number): number | null {
  const s = v.trim().replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && Math.abs(n) <= max ? n : null;
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <Card title={title}>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      {children}
    </Card>
  );
}

function Row({ wide, children }: { wide: boolean; children: React.ReactNode[] }) {
  return (
    <View style={[styles.row, wide && styles.rowWide]}>
      {children.map((c, i) => (
        <View key={i} style={styles.cell}>
          {c}
        </View>
      ))}
    </View>
  );
}

export function EventForm({
  mode,
  initial,
  title,
  onSubmit,
  submitLabel = mode === 'create' ? 'Veranstaltung anlegen' : 'Änderungen speichern',
  serverError,
  notice,
  imagesSlot,
  onBack,
}: EventFormProps) {
  const { width } = useWindowDimensions();
  const wide = width >= 560;
  const [state, setState] = useState<FormState>(initial);
  const [error, setError] = useState<{ field: FieldKey; message: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const refs = useRef<Record<string, Input | null>>({});
  const busy = useRef(false);

  useEffect(() => {
    setState(initial);
    setError(null);
  }, [initial]);

  const dirty = useMemo(() => JSON.stringify(state) !== JSON.stringify(initial), [state, initial]);

  useEffect(() => {
    if (!dirty || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty]);

  const patch = (p: Partial<FormState>) => {
    setState((s) => ({ ...s, ...p }));
    setError(null);
  };
  const reg = (key: string) => (el: Input | null) => {
    refs.current[key] = el;
  };
  const errFor = (key: FieldKey) => (error?.field === key ? error.message : undefined);

  const setPrice = (i: number, p: Partial<FormState['prices'][number]>) =>
    patch({ prices: state.prices.map((r, j) => (j === i ? { ...r, ...p } : r)) });
  const setMenu = (i: number, p: Partial<FormState['menu'][number]>) =>
    patch({ menu: state.menu.map((r, j) => (j === i ? { ...r, ...p } : r)) });

  const submit = async () => {
    if (busy.current) return;
    const err = validateForm(state, { mode, now: new Date() });
    if (err) {
      setError(err);
      refs.current[err.field]?.focus?.();
      return;
    }
    busy.current = true;
    setSubmitting(true);
    try {
      await onSubmit(state);
    } catch {
      // The parent reports failures via serverError.
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  };

  const back = () => (dirty ? setConfirmLeave(true) : onBack());

  const lat = parseCoord(state.lat, 90);
  const lng = parseCoord(state.lng, 180);
  const pin = lat !== null && lng !== null ? { lat, lng } : null;

  const slot =
    typeof imagesSlot === 'function'
      ? imagesSlot({ imageKeys: state.imageKeys, setImageKeys: (imageKeys) => patch({ imageKeys }) })
      : imagesSlot;

  return (
    <View style={styles.root}>
      <Screen title={title}>
        <View style={styles.top}>
          <Button label="Zurück" variant="ghost" size="sm" onPress={back} />
        </View>
        <Heading>{title}</Heading>
        {notice}
        {serverError ? <Notice variant="error" message={serverError} /> : null}

        <Section title="Allgemein">
          <TextField
            ref={reg('title')}
            testID="title"
            label="Titel"
            placeholder="z.\u00A0B. Sommerfest am See…"
            autoComplete="off"
            value={state.title}
            onChangeText={(title) => patch({ title })}
            maxLength={100}
            error={errFor('title')}
          />
          <TextField
            ref={reg('description')}
            testID="description"
            label="Beschreibung"
            autoComplete="off"
            value={state.description}
            onChangeText={(description) => patch({ description })}
            multiline
            maxLength={2000}
            error={errFor('description')}
          />
          <View style={styles.group}>
            <Text style={styles.label}>Art</Text>
            <View role="radiogroup" aria-label="Art" accessibilityRole="radiogroup" style={styles.chips}>
              {EVENT_TYPES.map((t) => (
                <Chip key={t} label={EVENT_TYPE_LABELS[t]} selected={state.type === t} onPress={() => patch({ type: t })} />
              ))}
            </View>
            {errFor('type') ? (
              <Text role="alert" style={styles.error}>
                {errFor('type')}
              </Text>
            ) : null}
          </View>
        </Section>

        <Section title="Wann">
          <Row wide={wide}>
            {[
              <DateTimeField
                key="s"
                ref={reg('startsAt')}
                testID="startsAt"
                label="Beginn"
                required
                value={state.startsAt}
                onChange={(startsAt) => patch({ startsAt })}
                error={errFor('startsAt')}
              />,
              <DateTimeField
                key="e"
                ref={reg('endsAt')}
                testID="endsAt"
                label="Ende (optional)"
                value={state.endsAt}
                onChange={(endsAt) => patch({ endsAt })}
                error={errFor('endsAt')}
              />,
            ]}
          </Row>
        </Section>

        <Section title="Ort">
          <TextField
            ref={reg('street')}
            testID="street"
            label="Straße"
            autoComplete="address-line1"
            placeholder="Musterstraße 1…"
            value={state.street}
            onChangeText={(street) => patch({ street })}
            error={errFor('street')}
          />
          <Row wide={wide}>
            {[
              <TextField
                key="z"
                ref={reg('zip')}
                testID="zip"
                label="PLZ"
                inputMode="numeric"
                autoComplete="postal-code"
                value={state.zip}
                onChangeText={(zip) => patch({ zip })}
                error={errFor('zip')}
              />,
              <TextField
                key="c"
                ref={reg('city')}
                testID="city"
                label="Stadt"
                autoComplete="postal-address-locality"
                value={state.city}
                onChangeText={(city) => patch({ city })}
                error={errFor('city')}
              />,
            ]}
          </Row>
          <TextField
            ref={reg('country')}
            testID="country"
            label="Land"
            autoComplete="country"
            value={state.country}
            onChangeText={(country) => patch({ country })}
            error={errFor('country')}
          />
          <LocationPicker
            value={pin}
            onChange={(v) => patch({ lat: v.lat.toFixed(6), lng: v.lng.toFixed(6) })}
            height={260}
          />
          <Row wide={wide}>
            {[
              <TextField
                key="la"
                ref={reg('lat')}
                testID="lat"
                label="Breitengrad"
                autoComplete="off"
                inputMode="decimal"
                value={state.lat}
                onChangeText={(lat) => patch({ lat })}
                error={errFor('lat')}
              />,
              <TextField
                key="lo"
                ref={reg('lng')}
                testID="lng"
                label="Längengrad"
                autoComplete="off"
                inputMode="decimal"
                value={state.lng}
                onChangeText={(lng) => patch({ lng })}
                error={errFor('lng')}
              />,
            ]}
          </Row>
        </Section>

        <Section title="Preise" hint="Optional, z.\u00A0B. Eintritt oder Vorverkauf.">
          {state.prices.map((p, i) => (
            <View key={i} style={styles.listItem}>
              <Row wide={wide}>
                {[
                  <TextField
                    key="l"
                    ref={reg(`prices.${i}.label`)}
                    testID={`prices-${i}-label`}
                    label="Bezeichnung"
                    placeholder="z.\u00A0B. Abendkasse…"
                    autoComplete="off"
                    value={p.label}
                    onChangeText={(label) => setPrice(i, { label })}
                    error={errFor(`prices.${i}.label`)}
                  />,
                  <TextField
                    key="a"
                    ref={reg(`prices.${i}.amount`)}
                    testID={`prices-${i}-amount`}
                    label="Betrag in €"
                    autoComplete="off"
                    inputMode="decimal"
                    value={p.amount}
                    onChangeText={(amount) => setPrice(i, { amount })}
                    error={errFor(`prices.${i}.amount`)}
                  />,
                ]}
              </Row>
              <Button
                label="Entfernen"
                variant="danger-ghost"
                size="sm"
                accessibilityLabel={`Preis ${i + 1} entfernen`}
                onPress={() => patch({ prices: state.prices.filter((_, j) => j !== i) })}
                style={styles.removeBtn}
              />
            </View>
          ))}
          {errFor('prices') ? (
            <Text role="alert" style={styles.error}>
              {errFor('prices')}
            </Text>
          ) : null}
          <Button
            label="Preis hinzufügen"
            variant="secondary"
            disabled={state.prices.length >= MAX_PRICES}
            onPress={() => patch({ prices: [...state.prices, { label: '', amount: '' }] })}
            style={styles.addBtn}
          />
        </Section>

        <Section title="Speisekarte" hint="Optional.">
          {state.menu.map((m, i) => (
            <View key={i} style={styles.listItem}>
              <Row wide={wide}>
                {[
                  <TextField
                    key="n"
                    ref={reg(`menu.${i}.name`)}
                    testID={`menu-${i}-name`}
                    label="Name"
                    placeholder="z.\u00A0B. Pommes…"
                    autoComplete="off"
                    value={m.name}
                    onChangeText={(name) => setMenu(i, { name })}
                    error={errFor(`menu.${i}.name`)}
                  />,
                  <TextField
                    key="p"
                    ref={reg(`menu.${i}.price`)}
                    testID={`menu-${i}-price`}
                    label="Preis in € (optional)"
                    autoComplete="off"
                    inputMode="decimal"
                    value={m.price}
                    onChangeText={(price) => setMenu(i, { price })}
                    error={errFor(`menu.${i}.price`)}
                  />,
                ]}
              </Row>
              <Button
                label="Entfernen"
                variant="danger-ghost"
                size="sm"
                accessibilityLabel={`Eintrag ${i + 1} entfernen`}
                onPress={() => patch({ menu: state.menu.filter((_, j) => j !== i) })}
                style={styles.removeBtn}
              />
            </View>
          ))}
          {errFor('menu') ? (
            <Text role="alert" style={styles.error}>
              {errFor('menu')}
            </Text>
          ) : null}
          <Button
            label="Eintrag hinzufügen"
            variant="secondary"
            disabled={state.menu.length >= MAX_MENU}
            onPress={() => patch({ menu: [...state.menu, { name: '', price: '' }] })}
            style={styles.addBtn}
          />
        </Section>

        {slot}
      </Screen>

      <View style={styles.footer}>
        <View style={[styles.footerInner, wide && styles.footerWide]}>
          <Button label={submitLabel} loading={submitting} onPress={submit} style={wide ? undefined : styles.submitFull} />
        </View>
      </View>

      <ConfirmDialog
        visible={confirmLeave}
        title="Ungespeicherte Änderungen verwerfen?"
        message="Deine Änderungen gehen verloren, wenn du diese Seite verlässt."
        confirmLabel="Verwerfen"
        destructive
        onConfirm={() => {
          setConfirmLeave(false);
          onBack();
        }}
        onCancel={() => setConfirmLeave(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  top: { alignItems: 'flex-start' },
  hint: { ...typography.meta, color: colors.muted },
  group: { gap: spacing.xs },
  label: { ...typography.meta, fontWeight: '600', color: colors.text },
  error: { ...typography.meta, color: colors.danger },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  row: { gap: spacing.lg },
  rowWide: { flexDirection: 'row' },
  cell: { flex: 1, minWidth: 0 },
  listItem: {
    gap: spacing.xs,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  removeBtn: { alignSelf: 'flex-start' },
  addBtn: { alignSelf: 'flex-start' },
  footer: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
    padding: spacing.md,
  },
  footerInner: { width: '100%', maxWidth: 720, alignSelf: 'center' },
  footerWide: { alignItems: 'flex-end' },
  submitFull: { width: '100%' },
});
