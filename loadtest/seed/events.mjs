// Deterministic generator for the load-test events (feature 012, AC-3).
// Pure: no I/O, no clock. Output depends only on `now`.
// Payload shape follows backend/internal/event/{event.go,validate.go}.
// The API publishes every created event (status "published"), so no status field.

export const COUNT = 240;
export const CENTER = { lat: 49.14, lng: 9.22 }; // Heilbronn
export const MAX_RADIUS_KM = 40;
export const WINDOW_DAYS = 60;
export const LT_TITLE_RE = /^LT-\d{4}$/;
export const TYPES = ['party', 'festival', 'concert', 'street_fest', 'club', 'other'];

const KM_PER_DEG_LAT = 111.32;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round5 = (x) => Math.round(x * 1e5) / 1e5;
const iso = (ms) => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');

export function buildLoadtestEvents(now) {
  const rand = mulberry32(0x1f0ad7e5);
  const t0 = Math.floor(now.getTime() / 1000) * 1000;
  const span = WINDOW_DAYS * DAY_MS - 2 * HOUR_MS;
  const kmPerDegLng = KM_PER_DEG_LAT * Math.cos((CENTER.lat * Math.PI) / 180);
  const events = [];
  for (let i = 0; i < COUNT; i++) {
    // Jittered sunflower grid: uniform area density out to MAX_RADIUS_KM.
    const r = MAX_RADIUS_KM * Math.sqrt((i + 0.5 + (rand() - 0.5) * 0.6) / COUNT);
    const theta = i * GOLDEN_ANGLE + (rand() - 0.5) * 0.4;
    const lat = round5(CENTER.lat + (r * Math.sin(theta)) / KM_PER_DEG_LAT);
    const lng = round5(CENTER.lng + (r * Math.cos(theta)) / kmPerDegLng);
    const n = String(i + 1).padStart(4, '0');
    const startMs = t0 + HOUR_MS + Math.floor(((i * 97) % COUNT) / COUNT * span);
    events.push({
      title: `LT-${n}`,
      description: `Load-test event ${n} (feature 012 seed marker). Safe to delete.`,
      type: TYPES[i % TYPES.length],
      startsAt: iso(startMs),
      endsAt: iso(startMs + 4 * HOUR_MS),
      address: {
        street: `Teststrasse ${(i % 120) + 1}`,
        zip: String(74000 + ((i * 7) % 100)),
        city: 'Heilbronn',
        country: 'DE',
      },
      location: { lat, lng },
      prices: [{ label: 'Eintritt', amount: 500 + (i % 10) * 100, currency: 'EUR' }],
      menu: [{ name: 'Bier', price: { amount: 400, currency: 'EUR' } }],
    });
  }
  return events;
}
