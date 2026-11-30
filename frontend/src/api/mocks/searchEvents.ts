import type { EventType, Page, PublicEvent } from '../types';
import eventsMock from './events.json';

type StoredEvent = Omit<PublicEvent, 'distanceKm' | 'type'> & { type: string };

const KONSTANZ = { lat: 47.6603, lng: 9.1758 };
const EARTH_RADIUS_KM = 6371;

function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(bLat - aLat);
  const dLng = rad(bLng - aLng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

function num(v: string | undefined, fallback: number): number {
  if (v === undefined || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

// Mirrors GET /events of the backend (spec 005 AC-2..AC-11) on top of events.json.
export function searchEventsMock(
  query: Record<string, string | undefined>,
  now: Date = new Date(),
  excludeIds: ReadonlySet<string> = new Set(),
): Page<PublicEvent> {
  const lat = num(query.lat, KONSTANZ.lat);
  const lng = num(query.lng, KONSTANZ.lng);
  const radius = num(query.radiusKm, 25);
  const from = query.from ? new Date(query.from).getTime() : now.getTime();
  const to = query.to ? new Date(query.to).getTime() : Infinity;
  const types = query.type
    ? query.type
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
    : [];
  const city = query.city?.trim().toLowerCase();
  const limit = Math.max(1, Math.min(100, Math.floor(num(query.limit, 20))));
  const offset = Math.max(0, Math.floor(num(query.cursor, 0)));

  const matches = (eventsMock.items as StoredEvent[])
    .map((e) => ({
      ...e,
      type: e.type as EventType,
      distanceKm: Math.round(haversineKm(lat, lng, e.location.lat, e.location.lng) * 10) / 10,
    }))
    .filter((e) => {
      if (excludeIds.has(e.id)) return false;
      const start = new Date(e.startsAt).getTime();
      if (e.distanceKm > radius) return false;
      if (start < from || start > to) return false;
      if (types.length > 0 && !types.includes(e.type)) return false;
      if (city && e.address.city.trim().toLowerCase() !== city) return false;
      return true;
    })
    .sort((a, b) =>
      a.startsAt === b.startsAt ? a.id.localeCompare(b.id) : a.startsAt < b.startsAt ? -1 : 1,
    );

  const items = matches.slice(offset, offset + limit) as PublicEvent[];
  const next = offset + limit;
  return { items, nextCursor: next < matches.length ? String(next) : null };
}
