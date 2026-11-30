import { StyleSheet, Text, View } from 'react-native';
import type { MapProps } from './Map.types';
import { colors, radii, spacing, typography } from './theme';

// Native placeholder (ADR-003: the map is web-only). Never imports leaflet.
export default function Map(_props: MapProps) {
  return (
    <View style={styles.box} accessibilityLiveRegion="polite">
      <Text style={styles.text}>Karte ist nur in der Web-Version verfügbar.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
  },
  text: { ...typography.body, color: colors.muted, textAlign: 'center' },
});
