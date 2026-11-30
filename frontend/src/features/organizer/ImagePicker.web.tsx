import React from 'react';

import { Button } from '../../ui/Button';

export interface ImagePickerProps {
  onPick(file: File): void;
  disabled?: boolean;
  busy?: boolean;
}

export function ImagePicker({ onPick, disabled, busy }: ImagePickerProps) {
  const open = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.setAttribute('aria-label', 'Bilddatei auswählen');
    input.accept = 'image/jpeg,image/png,image/webp';
    input.onchange = () => {
      const file = input.files?.[0];
      input.value = '';
      if (file) onPick(file);
    };
    input.click();
  };
  return (
    <Button
      variant="secondary"
      label={busy ? 'Lädt hoch …' : 'Bild hinzufügen'}
      accessibilityLabel="Bild hinzufügen"
      onPress={open}
      disabled={disabled}
    />
  );
}
