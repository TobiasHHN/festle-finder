import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { Button } from '../../ui/Button';
import { imageUrl } from '../details/imageUrls';
import { colors, radii, spacing, typography } from '../map/theme';
import { MAX_IMAGES, moveImage, removeImage } from './images';

export interface ImageListProps {
  keys: string[];
  previews: Record<string, string>;
  cloudfrontDomain: string | null;
  onChange(keys: string[]): void;
  picker?: React.ReactNode;
}

function fileName(key: string): string {
  return key.split('/').filter(Boolean).pop() ?? key;
}

export function ImageList({ keys, previews, cloudfrontDomain, onChange, picker }: ImageListProps) {
  const full = keys.length >= MAX_IMAGES;
  return (
    <View style={styles.root} testID="image-list">
      <Text style={styles.counter}>{`${keys.length}/${MAX_IMAGES} Bilder`}</Text>
      {keys.length > 0 ? (
        <View style={styles.grid}>
          {keys.map((key, i) => {
            const src = previews[key] ?? (cloudfrontDomain ? imageUrl(cloudfrontDomain, key) : null);
            const pos = i + 1;
            return (
              <View key={key} style={styles.card} testID={`image-card-${i}`}>
                <View style={styles.thumb}>
                  {src ? (
                    <Image
                      source={{ uri: src }}
                      style={styles.img}
                      resizeMode="cover"
                      accessibilityLabel={`Bild ${pos}`}
                    />
                  ) : (
                    <Text style={styles.fallback} numberOfLines={2}>
                      {fileName(key)}
                    </Text>
                  )}
                  {i === 0 ? (
                    <View style={styles.badge}>
                      <Text style={styles.badgeText}>Titelbild</Text>
                    </View>
                  ) : null}
                </View>
                <View style={styles.actions}>
                  <Button
                    variant="ghost"
                    size="sm"
                    label="←"
                    accessibilityLabel={`Bild ${pos} nach vorne`}
                    disabled={i === 0}
                    onPress={() => onChange(moveImage(keys, i, -1))}
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    label="→"
                    accessibilityLabel={`Bild ${pos} nach hinten`}
                    disabled={i === keys.length - 1}
                    onPress={() => onChange(moveImage(keys, i, 1))}
                  />
                  <Button
                    variant="danger-ghost"
                    size="sm"
                    label="✕"
                    accessibilityLabel={`Bild ${pos} entfernen`}
                    onPress={() => onChange(removeImage(keys, i))}
                  />
                </View>
              </View>
            );
          })}
        </View>
      ) : null}
      {full ? <Text style={styles.hint}>{`Maximal ${MAX_IMAGES} Bilder`}</Text> : picker}
      <Text style={styles.hint}>Entfernte Bilder werden beim Speichern endgültig gelöscht.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: spacing.md },
  counter: { ...typography.body, fontWeight: '600', color: colors.text },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  card: {
    flexGrow: 1,
    flexBasis: 200,
    maxWidth: '100%',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    overflow: 'hidden',
  },
  thumb: {
    aspectRatio: 4 / 3,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.sm,
  },
  img: { ...StyleSheet.absoluteFill, width: '100%', height: '100%' },
  fallback: { ...typography.meta, color: colors.muted, textAlign: 'center' },
  badge: {
    position: 'absolute',
    top: spacing.sm,
    left: spacing.sm,
    backgroundColor: colors.accent,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  badgeText: { ...typography.meta, color: colors.accentText, fontWeight: '600' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', padding: spacing.xs },
  hint: { ...typography.meta, color: colors.muted },
});
