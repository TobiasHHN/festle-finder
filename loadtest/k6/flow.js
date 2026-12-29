// One-iteration building blocks for the k6 scenarios (feature 012).
import http from 'k6/http';
import { check, sleep } from 'k6';
import { searchParams, searchQuery } from './config.js';

function parseJson(res) {
  try {
    return res.json();
  } catch (_) {
    return null;
  }
}

/** GET /events with `params`, or a rotated parameter set; returns the ids of the returned items. */
export function search(baseUrl, step, now = new Date(), params) {
  // __VU / __ITER do not exist in setup(); fall back to 0 there.
  const vu = typeof __VU === 'undefined' ? 0 : __VU;
  const iter = typeof __ITER === 'undefined' ? 0 : __ITER;
  const idx = (Math.max(vu, 1) + iter) % searchParams.length;
  const url = `${baseUrl}/events?${searchQuery(params || searchParams[idx], now)}`;
  const res = http.get(url, { tags: { name: 'search', step } });
  const body = parseJson(res);
  const ok = check(res, {
    'search status 200': (r) => r.status === 200,
    'search has items array': () => body !== null && Array.isArray(body.items),
  });
  if (!ok || body === null || !Array.isArray(body.items)) return [];
  return body.items.map((e) => e && e.id).filter((id) => typeof id === 'string' && id !== '');
}

/** GET /events/{id}; the name tag is fixed so the URL does not become a metric label. */
export function details(baseUrl, id, step) {
  const res = http.get(`${baseUrl}/events/${encodeURIComponent(id)}`, {
    tags: { name: 'details', step },
  });
  const body = parseJson(res);
  check(res, {
    'details status 200': (r) => r.status === 200,
    'details has id': () => body !== null && typeof body.id === 'string' && body.id !== '',
  });
}

/** Uniform 1-3 s think time. */
export function thinkTime() {
  sleep(1 + Math.random() * 2);
}
