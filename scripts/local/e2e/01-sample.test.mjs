// AC-2 (sample data) and AC-3 (routes of the production module) against the running local app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  loadEnv, request, loginAs, awsOk, listMine, listPendingRequests, isFutureDate, parseRoutesTf, routeLines,
} from './env.mjs';

const env = loadEnv();
const TYPES = ['party', 'concert', 'street_fest', 'festival', 'club', 'other'];

test('AC-2 sample data: events of all types, several cities, future dates, one image', async (t) => {
  const organizer = (await loginAs(env, 'organizer')).idToken;
  const items = await listMine(env, organizer);
  const live = items.filter((e) => e.status !== 'deleted');
  assert.ok(live.length >= 12, `expected at least 12 sample events of the organizer, found ${live.length}`);
  const types = new Set(live.map((e) => e.type));
  for (const ty of TYPES) assert.ok(types.has(ty), `no sample event of type ${ty}`);
  const cities = new Set(live.map((e) => e.address?.city));
  assert.ok(cities.size >= 2, `expected at least 2 cities, found ${cities.size}`);
  for (const e of live) assert.ok(isFutureDate(e.startsAt), `sample event "${e.title}" is not in the future: ${e.startsAt}`);

  const withImage = live.filter((e) => Array.isArray(e.imageKeys) && e.imageKeys.length > 0);
  assert.ok(withImage.length >= 1, 'no sample event has an image');
  const img = await request(env, 'GET', `/${withImage[0].imageKeys[0]}`, { headers: { accept: 'image/*' } });
  assert.equal(img.status, 200, 'the sample image is not readable through the proxy');
  assert.match(String(img.headers['content-type']), /^image\//, 'the sample image has no image content type');
  assert.ok(img.buf.length > 100, 'the sample image is empty');

  // The public list shows the same data (anonymous, around Konstanz where the image event is).
  const one = withImage[0];
  const q = `lat=${one.location.lat}&lng=${one.location.lng}&radiusKm=50&limit=100`;
  const pub = await request(env, 'GET', `/events?${q}`);
  assert.equal(pub.status, 200, 'the public event list does not answer 200');
  assert.ok((pub.json()?.items ?? []).some((e) => e.id === one.id), 'the image event is missing in the public list');
  t.diagnostic(`organizer events: ${live.length}, types: ${types.size}, cities: ${cities.size}, with image: ${withImage.length}`);

  fs.writeFileSync(path.join(env.appDir, 'e2e-snapshot.json'), JSON.stringify({ events: items.length }));
});

test('AC-2 sample data: the applicant request is pending (or a person decided it)', async (t) => {
  const applicant = (await loginAs(env, 'applicant')).idToken;
  const mine = await request(env, 'GET', '/me/organizer-request', { token: applicant });
  assert.equal(mine.status, 200, 'the applicant has no organizer request');
  const status = mine.json()?.status;
  const admin = (await loginAs(env, 'admin')).idToken;
  const pending = await listPendingRequests(env, admin);
  if (status !== 'pending') {
    t.diagnostic(`the applicant request is "${status}": a person already decided it, nothing to check for "pending"`);
    t.diagnostic('(to get the pending request back, restart the app on a fresh emulator)');
  } else {
    const sub = mine.json()?.userId;
    assert.ok(pending.some((r) => r.userId === sub), 'the pending request is missing in the admin list');
  }
  const snap = path.join(env.appDir, 'e2e-snapshot.json');
  const prev = fs.existsSync(snap) ? JSON.parse(fs.readFileSync(snap, 'utf8')) : {};
  fs.writeFileSync(snap, JSON.stringify({ ...prev, pending: pending.length, applicantStatus: status }));
});

test('AC-3 the deployed routes equal the route keys of infra/modules/api', async () => {
  const wanted = parseRoutesTf(fs.readFileSync(env.routesFile, 'utf8'));
  assert.ok(wanted.length >= 8, `routes.tf: found only ${wanted.length} routes`);

  const apis = (await awsOk(env, ['apigatewayv2', 'get-apis']))?.Items ?? [];
  const mine = apis.filter((a) => /^partyfinder-dev-emulator/.test(a.Name ?? ''));
  assert.equal(mine.length, 1, `expected one emulated HTTP API named partyfinder-dev-emulator*, found ${mine.length}`);
  const apiId = mine[0].ApiId;

  const routes = (await awsOk(env, ['apigatewayv2', 'get-routes', '--api-id', apiId]))?.Items ?? [];
  const authorizers = (await awsOk(env, ['apigatewayv2', 'get-authorizers', '--api-id', apiId]))?.Items ?? [];
  const nameOf = new Map(authorizers.map((a) => [a.AuthorizerId, a.Name]));
  const deployed = routes.map((r) => ({
    key: r.RouteKey, auth: r.AuthorizationType ?? 'NONE', authorizer: r.AuthorizerId ? nameOf.get(r.AuthorizerId) ?? '?' : null,
  }));
  assert.deepEqual(routeLines(deployed), routeLines(wanted), 'deployed routes differ from infra/modules/api/routes.tf');

  const cors = (await awsOk(env, ['apigatewayv2', 'get-api', '--api-id', apiId]))?.CorsConfiguration ?? {};
  assert.ok((cors.AllowOrigins ?? []).includes(env.appOrigin), 'the CORS settings do not allow the app origin');
});
