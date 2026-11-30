import { useImperativeHandle, useRef, useState, type ComponentRef } from 'react';
import type { TextInput } from 'react-native';
import { TextField } from '../../ui/TextField';
import type { DateTimeFieldProps } from './DateTimeField.types';

/** "YYYY-MM-DDTHH:mm" -> "TT.MM.JJJJ HH:MM" (pure string transform, no timezone involved). */
function toDe(v: string): string {
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  return m ? `${m[3]}.${m[2]}.${m[1]} ${m[4]}:${m[5]}` : '';
}

/** "TT.MM.JJJJ HH:MM" -> "YYYY-MM-DDTHH:mm", or '' while the text is incomplete/invalid. */
function fromDe(v: string): string {
  const m = v.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2})$/);
  if (!m) return '';
  const p = (s: string) => s.padStart(2, '0');
  return `${m[3]}-${p(m[2])}-${p(m[1])}T${p(m[4])}:${m[5]}`;
}

/** Native: plain text input in German format; keeps the typed text locally so partial input isn't wiped. */
export default function DateTimeField({ label, value, onChange, error, testID, ref }: DateTimeFieldProps) {
  const [text, setText] = useState(() => toDe(value));
  const inner = useRef<ComponentRef<typeof TextInput>>(null);
  useImperativeHandle(ref, () => ({ focus: () => inner.current?.focus() }), []);
  // Show the external value when it differs from what the typed text represents (e.g. form reset).
  const shown = fromDe(text) === value ? text : value === '' ? text : toDe(value);
  return (
    <TextField
      ref={inner}
      label={label}
      testID={testID}
      value={shown}
      onChangeText={(t) => {
        setText(t);
        onChange(fromDe(t));
      }}
      error={error}
      hint="Format: TT.MM.JJJJ HH:MM"
      placeholder="TT.MM.JJJJ HH:MM"
      inputMode="numeric"
    />
  );
}
