// AC-9 (organizer flow), AC-10 (images) and AC-11 (admin deletes) with a fresh temporary user.
// The user is created with the AWS CLI against the emulator (after the guard) and removed again, with its table
// items and events, also after a failure. The sample visitor is not used, so the sample state stays as it is.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildEvents, makePng } from '../seed.mjs';
import {
  loadEnv, request, loginAs, loginCredentials, claimsOf, aws, createRegistry, createTempUser, cleanup, sweepLeftovers,
  listMine, listPendingRequests,
} from './env.mjs';

const env = loadEnv();
const registry = createRegistry();
const st = {}; // shared state of the steps below: user, tokens, event ids
const tag = crypto.randomBytes(4).toString('hex');

before(async () => {
  await sweepLeftovers(env);
  st.admin = (await loginAs(env, 'admin')).idToken;
  st.organizer = (await loginAs(env, 'organizer')).idToken;
  st.before = { events: (await listMine(env, st.organizer)).length, pending: (await listPendingRequests(env, st.admin)).length };
});

after(async () => {
  const problems = await cleanup(env, registry);
  assert.deepEqual(problems, [], 'cleanup problems');
});

const eventBody = (title) => ({ ...buildEvents(new Date())[4], title, description: `Temporary event of the end-to-end checks (${tag}). Will be removed.` });

test('AC-9 a new user creates a profile and requests the organizer role', async () => {
  const u = await createTempUser(env, registry);
  st.user = u;
  const t1 = (await loginCredentials(env, 'user', u.email, u.password)).idToken;
  st.sub = claimsOf(t1).sub;
  registry.subs.add(st.sub);
  const me = await request(env, 'GET', '/me', { token: t1 });
  assert.equal(me.status, 200);
  assert.deepEqual(me.json().groups, [], 'a new user has no group');
  const prof = await request(env, 'POST', '/users', { token: t1, body: { firstName: 'Erika', lastName: 'Testfall' } });
  assert.equal(prof.status, 201, `profile: ${prof.status}`);
  const noRole = await request(env, 'POST', '/events', { token: t1, body: eventBody(`E2E ${tag} no role`) });
  assert.equal(noRole.status, 403, `a visitor must not create events, got ${noRole.status}`);
  const req = await request(env, 'POST', '/organizer-requests', {
    token: t1, body: { displayName: `E2E ${tag}`, contact: u.email, note: 'Temporary request of the end-to-end checks.' },
  });
  assert.equal(req.status, 201, `organizer request: ${req.status}`);
  const mine = await request(env, 'GET', '/me/organizer-request', { token: t1 });
  assert.equal(mine.json()?.status, 'pending');
  st.oldToken = t1;
});

test('AC-9 the admin sees the request and approves it; only a new login carries the creator group', async () => {
  const pending = await listPendingRequests(env, st.admin);
  assert.ok(pending.some((r) => r.userId === st.sub), 'the new request is missing in the admin list');
  const ok = await request(env, 'POST', `/admin/organizer-requests/${encodeURIComponent(st.sub)}/approve`, { token: st.admin });
  assert.equal(ok.status, 200, `approve: ${ok.status}`);
  const t2 = (await loginCredentials(env, 'user', st.user.email, st.user.password)).idToken;
  const me = await request(env, 'GET', '/me', { token: t2 });
  assert.ok((me.json()?.groups ?? []).includes('creator'), 'the new login has no creator group');
  st.token = t2;
});

test('AC-9 create, edit and read an event', async () => {
  const title = `E2E ${tag} Party`;
  const c = await request(env, 'POST', '/events', { token: st.token, body: eventBody(title) });
  assert.equal(c.status, 201, `create: ${c.status}`);
  st.event = c.json();
  registry.events.add(st.event.id);
  assert.equal(st.event.title, title);
  assert.equal(st.event.organizerId, st.sub, 'the event belongs to another user');

  const pub = await request(env, 'GET', `/events/${st.event.id}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.json().title, title);
  const q = `lat=${st.event.location.lat}&lng=${st.event.location.lng}&radiusKm=10&limit=100&type=other`;
  const list = await request(env, 'GET', `/events?${q}`);
  assert.ok((list.json()?.items ?? []).some((e) => e.id === st.event.id), 'the new event is missing in the public list');

  const edit = { ...eventBody(`${title} (geändert)`), description: 'Geändert.' };
  const put = await request(env, 'PUT', `/events/${st.event.id}`, { token: st.token, body: edit });
  assert.equal(put.status, 200, `edit: ${put.status}`);
  const again = await request(env, 'GET', `/events/${st.event.id}`);
  assert.equal(again.json().title, edit.title, 'the edit is not visible');
  assert.equal(again.json().description, 'Geändert.');

  // someone else's event cannot be edited: the sample organizer may not touch it, the visitor token neither
  const other = await request(env, 'PUT', `/events/${st.event.id}`, { token: st.organizer, body: edit });
  assert.ok([403, 404].includes(other.status), `another organizer edited the event (${other.status})`);
  const mine = await request(env, 'GET', '/me/events', { token: st.token });
  assert.ok((mine.json()?.items ?? []).some((e) => e.id === st.event.id), '/me/events does not list the event');
});

// ---------- AC-10 ----------

async function presign(token, size, contentType = 'image/png') {
  return request(env, 'POST', '/uploads', { token, body: { contentType, size } });
}

function uploadForm(fields, bytes, contentType = 'image/png') {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('file', new Blob([bytes], { type: contentType }), 'e2e.png'); // the file field comes last
  return form;
}

test('AC-10 upload through POST /uploads, attach to the event, read back the same bytes', async () => {
  const png = makePng(48, 32);
  const up = await presign(st.token, png.length);
  assert.equal(up.status, 200, `presign: ${up.status}`);
  const { key, url, fields } = up.json();
  assert.equal(url, `${env.proxyUrl}/_local/upload`, 'the upload URL does not point to the proxy');
  assert.match(key, /^images\//, 'the key is not under images/');
  const post = await fetch(url, { method: 'POST', body: uploadForm(fields, png), headers: { origin: env.appOrigin } });
  await post.arrayBuffer();
  assert.ok([200, 201, 204].includes(post.status), `upload to storage: ${post.status}`);
  assert.equal(post.headers.get('access-control-allow-origin'), env.appOrigin, 'the upload answer has no CORS header for the app');

  const body = { ...eventBody(st.event.title), imageKeys: [key] };
  const put = await request(env, 'PUT', `/events/${st.event.id}`, { token: st.token, body });
  assert.equal(put.status, 200, `attach image: ${put.status}`);
  const det = await request(env, 'GET', `/events/${st.event.id}`);
  assert.deepEqual(det.json().imageKeys, [key], 'the image key is not on the event');

  const img = await request(env, 'GET', `/${key}`, { headers: { accept: 'image/*' } });
  assert.equal(img.status, 200, `read back: ${img.status}`);
  assert.equal(img.headers['content-type'], 'image/png');
  assert.ok(img.buf.equals(png), 'the bytes read back differ from the uploaded ones');
  st.key = key;
});

test('AC-10 a too large upload is rejected', async () => {
  const big = await presign(st.token, 5 * 1024 * 1024 + 1);
  assert.equal(big.status, 400, `declared size above the limit: ${big.status}`);
  assert.equal(big.json()?.error?.code, 'VALIDATION_ERROR');
  const zero = await presign(st.token, 0);
  assert.equal(zero.status, 400, 'size 0');
  const wrongType = await presign(st.token, 100, 'text/html');
  assert.equal(wrongType.status, 400, 'content type text/html');

  // the storage enforces the declared size: 100 bytes declared, 5000 sent
  const up = await presign(st.token, 100);
  assert.equal(up.status, 200);
  const { url, fields } = up.json();
  const res = await fetch(url, { method: 'POST', body: uploadForm(fields, Buffer.alloc(5000, 1)), headers: { origin: env.appOrigin } });
  await res.arrayBuffer();
  assert.ok(res.status >= 400 && res.status < 500, `a file larger than declared must be refused, got ${res.status}`);
  const gone = await request(env, 'GET', `/${up.json().key}`);
  assert.ok(gone.status >= 400, 'the refused file can be read');
});

test('AC-10 nothing outside images/ can be written or read', async () => {
  const png = makePng(8, 8);
  // a changed object key is refused by the signed policy
  const up = await presign(st.token, png.length);
  const { fields, url } = up.json();
  const evil = { ...fields, key: 'secret/e2e.png' };
  const res = await fetch(url, { method: 'POST', body: uploadForm(evil, png), headers: { origin: env.appOrigin } });
  await res.arrayBuffer();
  assert.ok(res.status >= 400 && res.status < 500, `an upload with another key must be refused, got ${res.status}`);

  for (const p of [
    '/images/../secret/e2e.png', '/images/%2e%2e/secret/e2e.png', '/images/..%2fsecret%2fe2e.png', '/images//x.png',
    '/images/', '/images', '/images/a%5cb.png', '/images/%00.png',
  ]) {
    const r = await request(env, 'GET', p);
    assert.equal(r.status, 400, `GET ${p}: expected 400, got ${r.status}`);
  }
  // Not under images/: these paths go to the gateway like any API path and are never served from the bucket.
  // /<bucket>/... is special in the emulator: gateway and S3 share the address, so S3 answers the gateway call
  // itself (anonymous, 403 AccessDenied) instead of the gateway's 401. Either way nothing is readable.
  for (const p of ['/secret/e2e.png', `/${env.ids.bucket}/secret/e2e.png`, `/${env.ids.bucket}/${st.key}`, `/${env.ids.bucket}`]) {
    for (const token of [undefined, st.token]) {
      const r = await request(env, 'GET', p, { token });
      assert.ok([401, 403, 404].includes(r.status), `GET ${p}${token ? ' with token' : ''}: expected 401/403/404, got ${r.status}`);
      assert.ok(!/^image\//.test(String(r.headers['content-type'])), `GET ${p} returned an image`);
    }
  }
  const missing = await request(env, 'GET', '/images/e2e-does-not-exist.png');
  assert.ok(missing.status === 403 || missing.status === 404, `a missing image: ${missing.status}`);
  const post = await request(env, 'POST', `/${st.key}`, { body: 'x' });
  assert.equal(post.status, 405, 'only GET is allowed on images');
  const put = await request(env, 'PUT', `/${st.key}`, { body: 'x' });
  assert.equal(put.status, 405, 'only GET is allowed on images');
});

// ---------- AC-11 ----------

test('AC-11 the admin deletes an event: gone from the list, details answer 404', async () => {
  const c = await request(env, 'POST', '/events', { token: st.token, body: eventBody(`E2E ${tag} Admin`) });
  assert.equal(c.status, 201);
  const id = c.json().id;
  registry.events.add(id);
  const q = `lat=${c.json().location.lat}&lng=${c.json().location.lng}&radiusKm=10&limit=100&type=other`;
  const listed = await request(env, 'GET', `/events?${q}`);
  assert.ok((listed.json()?.items ?? []).some((e) => e.id === id), 'the event is not listed before the delete');

  const noRight = await request(env, 'DELETE', `/admin/events/${id}`, { token: st.token });
  assert.equal(noRight.status, 401, 'an organizer token must not open /admin/events');
  const del = await request(env, 'DELETE', `/admin/events/${id}`, { token: st.admin });
  assert.equal(del.status, 204, `admin delete: ${del.status}`);

  const gone = await request(env, 'GET', `/events/${id}`);
  assert.equal(gone.status, 404, `details after the delete: ${gone.status}`);
  const after2 = await request(env, 'GET', `/events?${q}`);
  assert.ok(!(after2.json()?.items ?? []).some((e) => e.id === id), 'the deleted event is still listed');
});

test('AC-9 the organizer deletes the own event', async () => {
  const del = await request(env, 'DELETE', `/events/${st.event.id}`, { token: st.token });
  assert.equal(del.status, 204, `delete: ${del.status}`);
  const gone = await request(env, 'GET', `/events/${st.event.id}`);
  assert.equal(gone.status, 404, `details after the delete: ${gone.status}`);
  const q = `lat=${st.event.location.lat}&lng=${st.event.location.lng}&radiusKm=10&limit=100&type=other`;
  const list = await request(env, 'GET', `/events?${q}`);
  assert.ok(!(list.json()?.items ?? []).some((e) => e.id === st.event.id), 'the deleted event is still listed');
});

test('cleanup removes the temporary user, its items and its events; sample data is unchanged', async () => {
  const problems = await cleanup(env, registry);
  assert.deepEqual(problems, [], 'cleanup problems');
  const u = await aws(env, ['cognito-idp', 'admin-get-user', '--user-pool-id', env.ids.userPool, '--username', st.user.email]);
  assert.notEqual(u.code, 0, 'the temporary user still exists');
  const left = await request(env, 'GET', `/events/${st.event.id}`);
  assert.equal(left.status, 404);
  const now = { events: (await listMine(env, st.organizer)).length, pending: (await listPendingRequests(env, st.admin)).length };
  assert.deepEqual(now, st.before, 'the counts of the sample data changed');
});
