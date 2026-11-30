import L from 'leaflet';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { getConfig } from '../../config';
import { colors, radii, spacing, typography } from '../map/theme';
import { useStartPosition } from '../map/useStartPosition';
import type { LocationPickerProps } from './LocationPicker.types';
import { pinFromClick } from './pin';

// Side-effect CSS import (Metro web), same as Map.web.tsx.
require('leaflet/dist/leaflet.css');

const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const ZOOM_WITH_VALUE = 13;
const ZOOM_WITHOUT_VALUE = 11;

// CSS-only pin (no image assets, so no bundler icon path issues).
const pinIcon = L.divIcon({
  className: '',
  html: `<div style="width:18px;height:18px;border-radius:50%;background:${colors.accent};border:3px solid ${colors.surface};box-shadow:0 0 0 1px ${colors.accent}"></div>`,
  iconSize: [18, 18],
  iconAnchor: [9, 9],
});

function ClickHandler({ value, onChange }: Pick<LocationPickerProps, 'value' | 'onChange'>) {
  const map = useMap();
  useMapEvents({ click: (e) => onChange(pinFromClick(e.latlng.lat, e.latlng.lng)) });
  // Re-center only when the value changes (fields edited / click), not on every render.
  useEffect(() => {
    if (!value) return;
    const c = map.getCenter();
    if (Math.abs(c.lat - value.lat) > 1e-6 || Math.abs(c.lng - value.lng) > 1e-6) {
      map.setView([value.lat, value.lng], Math.max(map.getZoom(), ZOOM_WITH_VALUE));
    }
  }, [map, value?.lat, value?.lng]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

export default function LocationPicker({ value, onChange, height = 280 }: LocationPickerProps) {
  const start = useStartPosition();
  const center = value ?? start.center;
  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>Klicke auf die Karte, um den Standort zu setzen.</Text>
      <View style={[styles.map, { height }]} role="group" aria-label="Karte zur Standortwahl">
        <MapContainer
          center={[center.lat, center.lng]}
          zoom={value ? ZOOM_WITH_VALUE : ZOOM_WITHOUT_VALUE}
          keyboard
          scrollWheelZoom={false}
          style={{ height: '100%', width: '100%' }}
        >
          <TileLayer url={getConfig().mapTileUrl} attribution={ATTRIBUTION} />
          {value ? <Marker position={[value.lat, value.lng]} icon={pinIcon} /> : null}
          <ClickHandler value={value} onChange={onChange} />
        </MapContainer>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs },
  label: { ...typography.meta, fontWeight: '600', color: colors.text },
  map: { borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
});
