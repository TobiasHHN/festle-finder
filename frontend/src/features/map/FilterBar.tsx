import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { EventType } from '../../api/types';
import { RADIUS_OPTIONS } from './constants';
import { parseDateInput, type DatePreset } from './dateRange';
import { EVENT_TYPES, eventTypeLabel } from './eventTypes';
import {
  MIN_TOUCH_TARGET,
  colors,
  eventTypeColor,
  focusRing,
  interactiveStyle,
  radii,
  spacing,
  typography,
} from './theme';

export interface FilterBarProps {
  radiusKm: number;
  onRadiusChange: (km: number) => void;
  preset: DatePreset | 'custom';
  onPresetChange: (preset: DatePreset) => void;
  onCustomRange: (fromIso: string, toIso?: string) => void;
  types: EventType[];
  onToggleType: (type: EventType) => void;
  city: string;
  onCityChange: (text: string) => void;
}

const PRESETS: { value: DatePreset; label: string }[] = [
  { value: 'today', label: 'Heute' },
  { value: 'weekend', label: 'Dieses Wochenende' },
  { value: 'upcoming', label: 'Alle kommenden' },
];

const FORMAT_ERROR = 'Bitte ein Datum im Format JJJJ-MM-TT eingeben.';
const ORDER_ERROR = '„Bis“ muss nach „Von“ liegen.';

function Chip({
  label,
  selected,
  onPress,
  role,
  children,
}: {
  label: string;
  selected: boolean;
  role: 'radio' | 'checkbox';
  onPress: () => void;
  children?: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityState={{ checked: selected }}
      accessibilityLabel={label}
      onPress={onPress}
      style={(s: { pressed: boolean; hovered?: boolean; focused?: boolean }) => [
        styles.chip,
        selected && styles.chipSelected,
        // Selected chips keep their accent fill; only the focus ring is added.
        selected ? focusRing(!!s.focused) : interactiveStyle(s),
      ]}
    >
      {children}
      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text>
    </Pressable>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionLabel}>{label}</Text>
      {children}
    </View>
  );
}

export function FilterBar(props: FilterBarProps) {
  const { radiusKm, preset, types, city } = props;
  const [customOpen, setCustomOpen] = useState(preset === 'custom');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState('');

  const customActive = customOpen || preset === 'custom';

  const apply = () => {
    const fromIso = parseDateInput(from);
    const toText = to.trim();
    const toIso = toText ? parseDateInput(toText, true) : undefined;
    if (!fromIso || (toText && !toIso)) {
      setError(FORMAT_ERROR);
      return;
    }
    if (toIso && new Date(toIso) <= new Date(fromIso)) {
      setError(ORDER_ERROR);
      return;
    }
    setError('');
    props.onCustomRange(fromIso, toIso ?? undefined);
  };

  return (
    <View style={styles.bar}>
      <Section label="Umkreis">
        <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel="Umkreis">
          {RADIUS_OPTIONS.map((km) => (
            <Chip
              key={km}
              role="radio"
              label={`${km} km`}
              selected={radiusKm === km}
              onPress={() => props.onRadiusChange(km)}
            />
          ))}
        </View>
      </Section>

      <Section label="Zeitraum">
        <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel="Zeitraum">
          {PRESETS.map((p) => (
            <Chip
              key={p.value}
              role="radio"
              label={p.label}
              selected={!customActive && preset === p.value}
              onPress={() => {
                setCustomOpen(false);
                setError('');
                props.onPresetChange(p.value);
              }}
            />
          ))}
          <Chip role="radio" label="Zeitraum…" selected={customActive} onPress={() => setCustomOpen(true)} />
        </View>
        {customActive && (
          <View style={styles.row}>
            <View style={styles.field}>
              <Text nativeID="filter-from-label" style={styles.fieldLabel}>
                Von
              </Text>
              <TextInput
                value={from}
                onChangeText={setFrom}
                placeholder="2027-07-17…"
                placeholderTextColor={colors.muted}
                autoComplete="off"
                autoCorrect={false}
                onSubmitEditing={apply}
                accessibilityLabel="Von"
                accessibilityLabelledBy="filter-from-label"
                style={styles.input}
              />
            </View>
            <View style={styles.field}>
              <Text nativeID="filter-to-label" style={styles.fieldLabel}>
                Bis
              </Text>
              <TextInput
                value={to}
                onChangeText={setTo}
                placeholder="2027-07-17…"
                placeholderTextColor={colors.muted}
                autoComplete="off"
                autoCorrect={false}
                onSubmitEditing={apply}
                accessibilityLabel="Bis"
                accessibilityLabelledBy="filter-to-label"
                style={styles.input}
              />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Übernehmen"
              onPress={apply}
              style={(s: { pressed: boolean; hovered?: boolean; focused?: boolean }) => [
                styles.applyButton,
                s.pressed || s.hovered ? styles.applyButtonActive : null,
                focusRing(!!s.focused),
              ]}
            >
              <Text style={styles.applyText}>Übernehmen</Text>
            </Pressable>
          </View>
        )}
        <View accessibilityLiveRegion="polite">
          {error ? <Text style={styles.error}>{error}</Text> : null}
        </View>
      </Section>

      <Section label="Art">
        <View style={styles.row} accessibilityRole="group" accessibilityLabel="Art">
          {EVENT_TYPES.map((t) => (
            <Chip
              key={t}
              role="checkbox"
              label={eventTypeLabel(t)}
              selected={types.includes(t)}
              onPress={() => props.onToggleType(t)}
            >
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                aria-hidden
                style={[styles.dot, { backgroundColor: eventTypeColor(t) }]}
              />
            </Chip>
          ))}
        </View>
      </Section>

      <Section label="Ort">
        <View style={styles.cityRow}>
          <TextInput
            value={city}
            onChangeText={props.onCityChange}
            placeholder="z. B. Konstanz…"
            placeholderTextColor={colors.muted}
            accessibilityLabel="Ort filtern"
            autoComplete="off"
            autoCorrect={false}
            spellCheck={false}
            enterKeyHint="search"
            autoCapitalize="words"
            style={[styles.input, styles.cityInput]}
          />
          {city !== '' && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Ort löschen"
              onPress={() => props.onCityChange('')}
              style={(s: { pressed: boolean; hovered?: boolean; focused?: boolean }) => [
                styles.clear,
                interactiveStyle(s),
              ]}
            >
              <Text style={styles.clearText}>×</Text>
            </Pressable>
          )}
        </View>
      </Section>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { gap: spacing.md, padding: spacing.lg, backgroundColor: colors.surface },
  section: { gap: spacing.xs },
  sectionLabel: { ...typography.meta, color: colors.muted },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'flex-end' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipSelected: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { ...typography.body, color: colors.text },
  chipTextSelected: { color: colors.accentText },
  dot: { width: 10, height: 10, borderRadius: 5, borderWidth: 1, borderColor: colors.surface },
  field: { gap: spacing.xs, minWidth: 140, flexShrink: 1 },
  fieldLabel: { ...typography.meta, color: colors.muted },
  input: {
    ...typography.body,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  cityRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  cityInput: { flex: 1, minWidth: 0 },
  clear: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
  },
  clearText: { fontSize: 22, lineHeight: 28, color: colors.muted },
  applyButton: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.lg,
    justifyContent: 'center',
    borderRadius: radii.md,
    backgroundColor: colors.accent,
  },
  applyButtonActive: { backgroundColor: colors.accentHover },
  applyText: { ...typography.body, fontWeight: '600', color: colors.accentText },
  error: { ...typography.meta, color: colors.danger },
});
