// Shared load-test settings (feature 012). Plain ES module without k6/* imports,
// so k6 and `node --test` can both import it.

export const stressSteps = [
  { name: 'ramp-100', durationSec: 120, target: 100 },
  { name: 'nfr4', durationSec: 360, target: 100 },
  { name: 'ramp-200', durationSec: 60, target: 200 },
  { name: 'hold-200', durationSec: 180, target: 200 },
  { name: 'ramp-300', durationSec: 60, target: 300 },
  { name: 'hold-300', durationSec: 180, target: 300 },
  { name: 'ramp-500', durationSec: 120, target: 500 },
  { name: 'hold-500', durationSec: 180, target: 500 },
  { name: 'ramp-down', durationSec: 60, target: 0 },
];

export const stressOptions = {
  scenarios: {
    stress: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: stressSteps.map((s) => ({ duration: `${s.durationSec}s`, target: s.target })),
      gracefulRampDown: '30s',
    },
  },
  // Thresholds only on the NFR-4 step (hold 100 VUs); other steps are measured, not gated.
  thresholds: {
    'http_req_failed{step:nfr4}': ['rate==0'],
    'http_req_duration{step:nfr4,name:search}': ['p(95)<500'],
  },
};

export const spikeOptions = {
  scenarios: {
    spike: {
      executor: 'ramping-arrival-rate',
      startRate: 0,
      timeUnit: '1s',
      preAllocatedVUs: 300,
      maxVUs: 1000,
      stages: [
        { duration: '10s', target: 300 },
        { duration: '180s', target: 300 },
        { duration: '10s', target: 0 },
      ],
    },
  },
  // No latency threshold: the spike run only records behaviour.
  thresholds: {},
};

/** Name of the stress step active at elapsedSec (start <= t < end). */
export function stepAt(elapsedSec) {
  let start = 0;
  for (const s of stressSteps) {
    if (elapsedSec < start + s.durationSec) return s.name;
    start += s.durationSec;
  }
  return stressSteps[stressSteps.length - 1].name;
}

/** [{name, startUtc, endUtc}] as ISO strings for a run starting at startEpochMs. */
export function stepBoundaries(startEpochMs) {
  let t = startEpochMs;
  return stressSteps.map((s) => {
    const startUtc = new Date(t).toISOString();
    t += s.durationSec * 1000;
    return { name: s.name, startUtc, endUtc: new Date(t).toISOString() };
  });
}

export const CENTER = { lat: 49.14, lng: 9.22 }; // Heilbronn

// Event types allowed by the backend (backend/internal/event/event.go).
export const EVENT_TYPES = ['party', 'festival', 'concert', 'street_fest', 'club', 'other'];

export const searchParams = [
  { radiusKm: 5, windowDays: 7, limit: 20 },
  { radiusKm: 5, windowDays: 60, limit: 50, type: 'party' },
  { radiusKm: 10, windowDays: 7, limit: 50, type: 'concert' },
  { radiusKm: 10, windowDays: 60, limit: 20 },
  { radiusKm: 25, windowDays: 7, limit: 20, type: 'festival' },
  { radiusKm: 25, windowDays: 60, limit: 50 },
  { radiusKm: 25, windowDays: 60, limit: 20, type: 'club' },
  { radiusKm: 50, windowDays: 7, limit: 50 },
  { radiusKm: 50, windowDays: 60, limit: 20, type: 'street_fest' },
  { radiusKm: 50, windowDays: 60, limit: 50, type: 'other' },
];

// Spike setup(): collects event ids, so it must match the seeded events (no type filter).
export const SETUP_SEARCH = { radiusKm: 50, windowDays: 60, limit: 50 };

const DAY_MS = 86400000;
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** Query string for GET /events; from/to are RFC 3339 UTC, relative to now (Date or ms). */
export function searchQuery(params, now = new Date()) {
  const ms = now instanceof Date ? now.getTime() : now;
  const parts = [
    `lat=${CENTER.lat}`,
    `lng=${CENTER.lng}`,
    `radiusKm=${params.radiusKm}`,
    `from=${encodeURIComponent(iso(ms))}`,
    `to=${encodeURIComponent(iso(ms + params.windowDays * DAY_MS))}`,
  ];
  if (params.type) parts.push(`type=${params.type}`);
  parts.push(`limit=${params.limit}`);
  return parts.join('&');
}

// One iteration = 2 requests per ~3 s (2 s mean think time + ~1 s of requests).
const REQ_PER_SEC_PER_VU = 2 / 3;
const SPIKE_REQ_PER_ITERATION = 1.5;

/** Rough request count of a scenario ('stress' | 'spike'). */
export function estimateRequests(scenario) {
  if (scenario === 'stress') {
    let prev = 0;
    let total = 0;
    for (const s of stressSteps) {
      total += ((prev + s.target) / 2) * s.durationSec * REQ_PER_SEC_PER_VU;
      prev = s.target;
    }
    return Math.round(total);
  }
  if (scenario === 'spike') {
    let prev = 0;
    let total = 0;
    for (const st of spikeOptions.scenarios.spike.stages) {
      const sec = parseInt(st.duration, 10);
      total += ((prev + st.target) / 2) * sec * SPIKE_REQ_PER_ITERATION;
      prev = st.target;
    }
    return Math.round(total);
  }
  throw new Error(`unknown scenario: ${scenario}`);
}
