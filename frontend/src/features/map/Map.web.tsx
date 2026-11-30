import L from 'leaflet';
import { Link } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Circle, CircleMarker, MapContainer, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { getConfig } from '../../config';
import type { LatLng, MapProps } from './Map.types';
import { formatLocalDateTime } from './dateRange';
import { eventTypeLabel } from './eventTypes';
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

// Side-effect CSS import (Metro web); only this file loads Leaflet's stylesheet. No image assets are used.
require('leaflet/dist/leaflet.css');

const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const MIN_MOVE_METERS = 300;

type PressState = { pressed: boolean; hovered?: boolean; focused?: boolean };

function distanceMeters(a: LatLng, b: LatLng): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The map moved "far enough" from the searched center: > 1% of the radius, at least 300 m. */
function hasMovedAway(a: LatLng, b: LatLng, radiusKm: number): boolean {
  return distanceMeters(a, b) > Math.max(MIN_MOVE_METERS, radiusKm * 1000 * 0.01);
}

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function circleBounds(center: LatLng, radiusKm: number): L.LatLngBounds {
  return L.latLng(center.lat, center.lng).toBounds(radiusKm * 2000);
}

/** Recenters / refits when the props change and shows "Hier suchen" after the user moved the map. */
function MapController({ center, radiusKm, onSearchHere }: Pick<MapProps, 'center' | 'radiusKm' | 'onSearchHere'>) {
  const map = useMap();
  const [moved, setMoved] = useState<LatLng | null>(null);

  useEffect(() => {
    const el = map.getContainer();
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', 'Karte der Veranstaltungen');
  }, [map]);

  useEffect(() => {
    const animate = !prefersReducedMotion();
    const current = map.getCenter();
    setMoved(null);
    if (hasMovedAway({ lat: current.lat, lng: current.lng }, center, radiusKm)) {
      map.fitBounds(circleBounds(center, radiusKm), { animate });
    } else {
      // Same center (e.g. after "Hier suchen"): only adapt the zoom when the radius changed.
      const fit = map.getBoundsZoom(circleBounds(center, radiusKm));
      if (Math.abs(fit - map.getZoom()) >= 1) map.setView([center.lat, center.lng], fit, { animate });
    }
  }, [map, center.lat, center.lng, radiusKm]); // eslint-disable-line react-hooks/exhaustive-deps

  useMapEvents({
    moveend: () => {
      const c = map.getCenter();
      const here = { lat: c.lat, lng: c.lng };
      setMoved(hasMovedAway(here, center, radiusKm) ? here : null);
    },
  });

  if (!moved) return null;
  return (
    <View style={styles.searchHereWrap} pointerEvents="box-none">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Hier suchen"
        onPress={() => {
          const target = moved;
          setMoved(null);
          onSearchHere(target);
        }}
        style={(s: PressState) => [styles.searchHere, interactiveStyle(s), s.hovered || s.pressed ? styles.searchHereActive : null]}
      >
        <Text style={styles.searchHereText}>Hier suchen</Text>
      </Pressable>
    </View>
  );
}

export default function Map({ center, radiusKm, events, onSearchHere }: MapProps) {
  const initialBounds = useMemo(() => circleBounds(center, radiusKm), []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <View style={styles.root}>
      <MapContainer bounds={initialBounds} keyboard style={{ height: '100%', width: '100%' }}>
        <TileLayer url={getConfig().mapTileUrl} attribution={ATTRIBUTION} />
        <Circle
          center={[center.lat, center.lng]}
          radius={radiusKm * 1000}
          pathOptions={{ color: colors.accent, weight: 2, fillColor: colors.accent, fillOpacity: 0.08 }}
        />
        <CircleMarker
          center={[center.lat, center.lng]}
          radius={5}
          bubblingMouseEvents={false}
          pathOptions={{ color: colors.surface, weight: 2, fillColor: colors.accent, fillOpacity: 1 }}
        />
        {events.map((e) => (
          <CircleMarker
            key={e.id}
            center={[e.location.lat, e.location.lng]}
            radius={9}
            bubblingMouseEvents={false}
            pathOptions={{
              color: colors.surface,
              weight: 2,
              fillColor: eventTypeColor(e.type),
              fillOpacity: 1,
            }}
          >
            <Popup>
              <View style={styles.popup}>
                <Text accessibilityRole="header" aria-level={3} numberOfLines={2} style={styles.popupTitle}>
                  {e.title}
                </Text>
                <Text style={styles.popupMeta}>{eventTypeLabel(e.type)}</Text>
                <Text style={[styles.popupMeta, styles.tabular]}>{formatLocalDateTime(e.startsAt)}</Text>
                <Text numberOfLines={1} style={styles.popupMeta}>
                  {e.address.city}
                </Text>
                <Link href={`/events/${e.id}`} style={styles.popupLink}>
                  Details
                </Link>
              </View>
            </Popup>
          </CircleMarker>
        ))}
        <MapController center={center} radiusKm={radiusKm} onSearchHere={onSearchHere} />
      </MapContainer>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, position: 'relative', minHeight: 240, borderRadius: radii.md, overflow: 'hidden' },
  searchHereWrap: {
    position: 'absolute',
    top: spacing.md,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 1000,
  },
  searchHere: {
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.lg,
    justifyContent: 'center',
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    ...focusRing(false),
  },
  searchHereActive: { backgroundColor: colors.accentHover },
  searchHereText: { ...typography.title, color: colors.accentText },
  popup: { minWidth: 160, gap: 2 },
  popupTitle: { ...typography.title, color: colors.text },
  popupMeta: { ...typography.meta, color: colors.muted },
  tabular: { fontVariant: ['tabular-nums'] },
  popupLink: {
    ...typography.body,
    color: colors.accent,
    fontWeight: '600',
    textDecorationLine: 'underline',
    paddingTop: spacing.xs,
    minHeight: MIN_TOUCH_TARGET,
    display: 'flex',
    alignSelf: 'flex-start',
    alignItems: 'center',
  },
});
