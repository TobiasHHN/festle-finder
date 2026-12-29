import test from 'node:test';
import assert from 'node:assert/strict';
import {
  stressSteps, stressOptions, spikeOptions, stepAt, stepBoundaries, SETUP_SEARCH,
  CENTER, searchParams, searchQuery, estimateRequests, EVENT_TYPES,
} from '../k6/config.js';

test('stress steps names, durations, targets', () => {
  assert.deepEqual(
    stressSteps.map((s) => [s.name, s.durationSec, s.target]),
    [['ramp-100', 120, 100], ['nfr4', 360, 100], ['ramp-200', 60, 200], ['hold-200', 180, 200],
      ['ramp-300', 60, 300], ['hold-300', 180, 300], ['ramp-500', 120, 500], ['hold-500', 180, 500],
      ['ramp-down', 60, 0]],
  );
});

test('first hold is 100 VUs >= 300 s tagged nfr4; peak >= 500; later holds >= 60 s', () => {
  const holds = stressSteps.filter((s, i) => i > 0 && s.target === stressSteps[i - 1].target && s.target > 0);
  assert.equal(holds[0].name, 'nfr4');
  assert.equal(holds[0].target, 100);
  assert.ok(holds[0].durationSec >= 300);
  assert.ok(Math.max(...stressSteps.map((s) => s.target)) >= 500);
  for (const h of holds.slice(1)) assert.ok(h.durationSec >= 60);
});

test('stressOptions', () => {
  const sc = stressOptions.scenarios.stress;
  assert.equal(sc.executor, 'ramping-vus');
  assert.equal(sc.startVUs, 0);
  assert.deepEqual(sc.stages, stressSteps.map((s) => ({ duration: `${s.durationSec}s`, target: s.target })));
  assert.deepEqual(stressOptions.thresholds, {
    'http_req_failed{step:nfr4}': ['rate==0'],
    'http_req_duration{step:nfr4,name:search}': ['p(95)<500'],
  });
  for (const k of Object.keys(stressOptions.thresholds)) assert.ok(k.includes('step:nfr4'));
});

test('spikeOptions', () => {
  const sc = spikeOptions.scenarios.spike;
  assert.equal(sc.executor, 'ramping-arrival-rate');
  assert.equal(sc.startRate, 0);
  assert.equal(sc.timeUnit, '1s');
  assert.equal(sc.preAllocatedVUs, 300);
  assert.equal(sc.maxVUs, 1000);
  assert.deepEqual(sc.stages, [
    { duration: '10s', target: 300 }, { duration: '180s', target: 300 }, { duration: '10s', target: 0 },
  ]);
  assert.ok(parseInt(sc.stages[0].duration) <= 10 && sc.stages[0].target >= 200);
  assert.ok(parseInt(sc.stages[1].duration) >= 120);
  const keys = Object.keys(spikeOptions.thresholds ?? {});
  assert.ok(!keys.some((k) => k.startsWith('http_req_duration')));
});

test('stepAt boundaries', () => {
  assert.equal(stepAt(0), 'ramp-100');
  assert.equal(stepAt(119.9), 'ramp-100');
  assert.equal(stepAt(120), 'nfr4');
  assert.equal(stepAt(479), 'nfr4');
  assert.equal(stepAt(480), 'ramp-200');
  assert.equal(stepAt(1259), 'hold-500');
  assert.equal(stepAt(1319), 'ramp-down');
  assert.equal(stepAt(99999), 'ramp-down');
});

test('stepBoundaries', () => {
  const start = Date.UTC(2026, 0, 1, 12, 0, 0);
  const b = stepBoundaries(start);
  assert.equal(b.length, 9);
  assert.deepEqual(b[0], { name: 'ramp-100', startUtc: '2026-01-01T12:00:00.000Z', endUtc: '2026-01-01T12:02:00.000Z' });
  assert.equal(b[1].startUtc, b[0].endUtc);
  assert.equal(b[1].endUtc, '2026-01-01T12:08:00.000Z');
  assert.equal(b[8].name, 'ramp-down');
  assert.equal(b[8].endUtc, '2026-01-01T12:22:00.000Z');
});

test('estimateRequests within budget', () => {
  const s = estimateRequests('stress');
  const p = estimateRequests('spike');
  assert.ok(s > 150000 && s < 250000, `stress ${s}`);
  assert.ok(p > 70000 && p < 100000, `spike ${p}`);
  assert.ok(s + p <= 1_000_000);
  assert.throws(() => estimateRequests('x'));
});

test('search params and query', () => {
  assert.deepEqual(CENTER, { lat: 49.14, lng: 9.22 });
  assert.deepEqual([...new Set(searchParams.map((p) => p.radiusKm))].sort((a, b) => a - b), [5, 10, 25, 50]);
  assert.ok(searchParams.some((p) => p.type) && searchParams.some((p) => !p.type));
  assert.deepEqual([...new Set(searchParams.map((p) => p.windowDays))].sort((a, b) => a - b), [7, 60]);
  assert.deepEqual([...new Set(searchParams.map((p) => p.limit))].sort((a, b) => a - b), [20, 50]);
  for (const p of searchParams) if (p.type) assert.ok(EVENT_TYPES.includes(p.type));
  const now = new Date(Date.UTC(2026, 0, 1, 0, 0, 0));
  assert.equal(
    searchQuery({ radiusKm: 10, windowDays: 7, limit: 50, type: 'concert' }, now),
    'lat=49.14&lng=9.22&radiusKm=10&from=2026-01-01T00%3A00%3A00Z&to=2026-01-08T00%3A00%3A00Z&type=concert&limit=50',
  );
  assert.equal(
    searchQuery({ radiusKm: 5, windowDays: 60, limit: 20 }, now),
    'lat=49.14&lng=9.22&radiusKm=5&from=2026-01-01T00%3A00%3A00Z&to=2026-03-02T00%3A00%3A00Z&limit=20',
  );
});

test('SETUP_SEARCH is broad and has no type filter', () => {
  assert.equal(SETUP_SEARCH.radiusKm, 50);
  assert.equal(SETUP_SEARCH.windowDays, 60);
  assert.equal(SETUP_SEARCH.limit, 50);
  assert.ok(!('type' in SETUP_SEARCH));
});
