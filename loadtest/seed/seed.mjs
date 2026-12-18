// Idempotent seed for the load-test events (feature 012, AC-2, AC-3).
// Usage: STAGE=dev-<name> LOADTEST_ID_TOKEN=<idToken> node loadtest/seed/seed.mjs <apiUrl>
// Node 22, built-in modules only. The token is never printed or put in errors.
import { pathToFileURL } from 'node:url';
import { buildLoadtestEvents, LT_TITLE_RE } from './events.mjs';

const STAGE_RE = /^dev-[a-z]+$/;
const PAGE_LIMIT = 100;

function redact(text, token) {
  let s = String(text ?? '');
  if (token) s = s.split(token).join('[redacted]');
  return s;
}

function checkApiUrl(apiUrl) {
  let u;
  try {
    u = new URL(apiUrl);
  } catch {
    throw new Error('seed: apiUrl is not a valid URL');
  }
  const local = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  if (u.protocol !== 'https:' && !local) throw new Error('seed: apiUrl must start with https://');
  return u.origin + u.pathname.replace(/\/+$/, '');
}

async function call(fetchImpl, token, method, url, body) {
  const headers = { Authorization: `Bearer ${token}` };
  const init = { method, headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetchImpl(url, init);
  } catch (e) {
    throw new Error(`seed: ${method} request failed: ${redact(e && e.message, token)}`);
  }
  if (!res.ok) {
    let text = '';
    try {
      text = await res.text();
    } catch {
      // ignore
    }
    throw new Error(
      `seed: ${method} ${new URL(url).pathname} returned ${res.status}: ${redact(text, token).slice(0, 200)}`,
    );
  }
  return res;
}

export async function seed({
  apiUrl,
  token,
  stage,
  fetchImpl = fetch,
  now = new Date(),
  concurrency = 5,
  log = console.log,
}) {
  if (!STAGE_RE.test(stage ?? '')) {
    throw new Error(
      `seed: refusing to run for STAGE="${stage ?? ''}". Allowed stages: dev-<name> (lowercase letters). prod is never seeded.`,
    );
  }
  if (!token) throw new Error('seed: LOADTEST_ID_TOKEN is not set (ID token of an approved creator)');
  const base = checkApiUrl(apiUrl);

  const existing = new Set();
  let cursor = '';
  do {
    const q = new URLSearchParams({ limit: String(PAGE_LIMIT) });
    if (cursor) q.set('cursor', cursor);
    const res = await call(fetchImpl, token, 'GET', `${base}/me/events?${q}`);
    const page = await res.json();
    for (const it of page.items ?? []) {
      if (LT_TITLE_RE.test(it.title)) existing.add(it.title);
    }
    cursor = page.nextCursor || '';
  } while (cursor);

  const all = buildLoadtestEvents(now);
  const missing = all.filter((e) => !existing.has(e.title));
  let next = 0;
  const worker = async () => {
    while (next < missing.length) {
      const ev = missing[next++];
      await call(fetchImpl, token, 'POST', `${base}/events`, ev);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));

  const result = { created: missing.length, existed: all.length - missing.length };
  log(`created ${result.created}, already existed ${result.existed}`);
  return result;
}

async function main() {
  try {
    await seed({
      apiUrl: process.argv[2],
      token: process.env.LOADTEST_ID_TOKEN,
      stage: process.env.STAGE,
    });
  } catch (e) {
    console.error(redact(e && e.message, process.env.LOADTEST_ID_TOKEN));
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
