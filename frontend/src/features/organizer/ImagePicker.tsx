import React from 'react';
import { StyleSheet, Text } from 'react-native';

import { colors, typography } from '../map/theme';

export interface ImagePickerProps {
  onPick(file: File): void;
  disabled?: boolean;
  busy?: boolean;
}

export function ImagePicker(_props: ImagePickerProps) {
  return <Text style={styles.hint}>Bilder können nur in der Web-Version hochgeladen werden.</Text>;
}

const styles = StyleSheet.create({
  hint: { ...typography.meta, color: colors.muted },
});
