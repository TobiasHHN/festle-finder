import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { seed } from '../seed/seed.mjs';
import { buildLoadtestEvents } from '../seed/events.mjs';

const TOKEN = 'SECRET.TOKEN.VALUE';
const API = 'https://api.example.test';
const NOW = new Date('2026-12-01T00:00:00Z');
const SEED_PATH = fileURLToPath(new URL('../seed/seed.mjs', import.meta.url));

function fakeApi({ preexisting = [], pageSize = 7, failPost = false } = {}) {
  const titles = [...preexisting];
  const calls = { get: 0, post: 0, fetch: 0 };
  const fetchImpl = async (url, init) => {
    calls.fetch++;
    const u = new URL(url);
    const auth = init.headers.Authorization;
    if (failPost && init.method === 'POST') {
      calls.post++;
      return new Response(`boom, headers were ${JSON.stringify(init.headers)}`, { status: 500 });
    }
    if (init.method === 'GET' && u.pathname === '/me/events') {
      calls.get++;
      assert.equal(auth, `Bearer ${TOKEN}`);
      const start = Number(u.searchParams.get('cursor') || 0);
      const slice = titles.slice(start, start + pageSize);
      const nextCursor = start + pageSize < titles.length ? String(start + pageSize) : null;
      const items = slice.map((title) => ({ title }));
      items.push({ title: 'My real party' });
      return new Response(JSON.stringify({ items, nextCursor }), { status: 200 });
    }
    if (init.method === 'POST' && u.pathname === '/events') {
      calls.post++;
      titles.push(JSON.parse(init.body).title);
      return new Response('{}', { status: 201 });
    }
    return new Response('nope', { status: 404 });
  };
  return { fetchImpl, calls, titles };
}

const run = (api, extra = {}) => {
  const logs = [];
  const p = seed({ apiUrl: API, token: TOKEN, stage: 'dev-alice', now: NOW, log: (m) => logs.push(m), fetchImpl: api.fetchImpl, ...extra });
  return { p, logs };
};

test('first run creates 240, second run creates none', async () => {
  const api = fakeApi();
  const a = run(api);
  assert.deepEqual(await a.p, { created: 240, existed: 0 });
  assert.equal(api.calls.post, 240);
  assert.deepEqual(a.logs, ['created 240, already existed 0']);
  const b = run(api);
  assert.deepEqual(await b.p, { created: 0, existed: 240 });
  assert.equal(api.calls.post, 240);
  assert.ok(api.calls.get > 30, 'paged through nextCursor');
});

test('partial existing set', async () => {
  const titles = buildLoadtestEvents(NOW).slice(0, 100).map((e) => e.title);
  const api = fakeApi({ preexisting: titles });
  const r = run(api);
  assert.deepEqual(await r.p, { created: 140, existed: 100 });
  assert.equal(api.calls.post, 140);
});

test('concurrency is bounded', async () => {
  let active = 0;
  let max = 0;
  const fetchImpl = async (url, init) => {
    if (init.method === 'GET') return new Response(JSON.stringify({ items: [], nextCursor: null }));
    active++;
    max = Math.max(max, active);
    await new Promise((r) => setTimeout(r, 1));
    active--;
    return new Response('{}', { status: 201 });
  };
  await seed({ apiUrl: API, token: TOKEN, stage: 'dev-bob', fetchImpl, log: () => {} });
  assert.ok(max <= 5 && max > 1, `max ${max}`);
});

test('token never leaks in logs or errors', async () => {
  const api = fakeApi({ failPost: true });
  const r = run(api);
  const err = await r.p.then(() => null, (e) => e);
  assert.ok(err);
  assert.match(err.message, /500/);
  assert.ok(!err.message.includes(TOKEN));
  assert.ok(!JSON.stringify(r.logs).includes(TOKEN));
  const ok = run(fakeApi());
  await ok.p;
  assert.ok(!JSON.stringify(ok.logs).includes(TOKEN));
});

test('refuses bad stage or missing token before any fetch', async () => {
  for (const stage of ['prod', 'dev-Bad', 'dev-', undefined]) {
    const api = fakeApi();
    const { p } = run(api, { stage });
    await assert.rejects(p, /Allowed stages: dev-<name>/);
    assert.equal(api.calls.fetch, 0);
  }
  const api = fakeApi();
  await assert.rejects(run(api, { token: '' }).p, /LOADTEST_ID_TOKEN/);
  assert.equal(api.calls.fetch, 0);
});

test('apiUrl must be https (localhost http allowed)', async () => {
  const api = fakeApi();
  await assert.rejects(run(api, { apiUrl: 'http://example.com' }).p, /https/);
  assert.equal(api.calls.fetch, 0);
  const local = fakeApi();
  assert.deepEqual(await run(local, { apiUrl: 'http://localhost:8080' }).p, { created: 240, existed: 0 });
});

test('CLI exits non-zero for STAGE=prod without network', () => {
  const r = spawnSync(process.execPath, [SEED_PATH, API], {
    env: { PATH: process.env.PATH, STAGE: 'prod', LOADTEST_ID_TOKEN: TOKEN },
    encoding: 'utf8',
  });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /prod/);
  assert.ok(!r.stderr.includes(TOKEN) && !r.stdout.includes(TOKEN));
});
