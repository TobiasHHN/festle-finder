// AC-8: login of all three roles, identity, logout and the session cookie, through the proxy's login pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadEnv, request, loginAs, claimsOf,
} from './env.mjs';
import {
  login, callbackUrlFor, createJar, makePkce, parseLoginForm,
} from '../lib/login.mjs';

const env = loadEnv();

test('AC-8 visitor, organizer and admin sign in and /me shows the right identity', async () => {
  const subs = new Set();
  for (const role of ['visitor', 'organizer']) {
    const tok = await loginAs(env, role);
    const c = claimsOf(tok.idToken);
    assert.ok(String(c.iss).endsWith(`/${env.ids.userPool}`), `${role}: the token is not from the User Pool`);
    assert.equal(c.email, env.logins[role].email, `${role}: wrong email in the token`);
    const me = await request(env, 'GET', '/me', { token: tok.idToken });
    assert.equal(me.status, 200, `${role}: GET /me answered ${me.status}`);
    const j = me.json();
    assert.equal(j.sub, c.sub, `${role}: /me shows another subject`);
    assert.ok(String(j.issuer).endsWith(`/${env.ids.userPool}`), `${role}: /me shows another issuer`);
    assert.equal((j.groups ?? []).includes('creator'), role === 'organizer', `${role}: wrong creator membership`);
    subs.add(j.sub);
    const adm = await request(env, 'GET', '/admin/me', { token: tok.idToken });
    assert.equal(adm.status, 401, `${role}: a user token must not open /admin/me`);
  }
  const at = await loginAs(env, 'admin');
  const ac = claimsOf(at.idToken);
  assert.ok(String(ac.iss).endsWith(`/${env.ids.adminPool}`), 'admin: the token is not from the Admin Pool');
  assert.equal(ac.email, env.logins.admin.email, 'admin: wrong email in the token');
  const am = await request(env, 'GET', '/admin/me', { token: at.idToken });
  assert.equal(am.status, 200, `admin: GET /admin/me answered ${am.status}`);
  assert.equal(am.json().sub, ac.sub, 'admin: /admin/me shows another subject');
  assert.ok(String(am.json().issuer).endsWith(`/${env.ids.adminPool}`), 'admin: /admin/me shows another issuer');
  subs.add(am.json().sub);
  assert.equal(subs.size, 3, 'the three roles must be three different users');
  const onUserRoute = await request(env, 'GET', '/me', { token: at.idToken });
  assert.equal(onUserRoute.status, 401, 'an admin token must not open /me');
});

// Signs in and keeps the cookies of the whole login (the browser would keep them, too).
async function loginKeepingCookies(pool, who) {
  const jar = createJar();
  const f = async (url, init) => {
    const res = await fetch(url, init);
    jar.absorb(res.headers.getSetCookie?.() ?? []);
    return res;
  };
  const admin = pool === 'admin';
  await login({
    proxyUrl: env.proxyUrl, clientId: admin ? env.ids.adminClient : env.ids.userClient,
    redirectUri: callbackUrlFor(pool, env.appOrigin), username: env.logins[who].email, password: env.logins[who].password, fetchImpl: f,
  });
  return jar;
}

// GET /oauth2/authorize with the cookies of the jar, redirects inside the proxy followed:
// { kind: 'callback', location } (signed in without a question) or { kind: 'form' } (the login form is shown).
async function authorizeWith(pool, jar) {
  const admin = pool === 'admin';
  const redirectUri = callbackUrlFor(pool, env.appOrigin);
  const { challenge, state } = makePkce();
  const u = new URL('/oauth2/authorize', env.proxyUrl);
  for (const [k, v] of Object.entries({
    client_id: admin ? env.ids.adminClient : env.ids.userClient, response_type: 'code', scope: 'openid email profile',
    redirect_uri: redirectUri, state, code_challenge: challenge, code_challenge_method: 'S256',
  })) u.searchParams.set(k, v);
  let url = u.toString();
  for (let i = 0; i < 8; i++) {
    const headers = {};
    const cookie = jar.header();
    if (cookie) headers.cookie = cookie;
    const res = await fetch(url, { redirect: 'manual', headers });
    jar.absorb(res.headers.getSetCookie?.() ?? []);
    if (res.status >= 300 && res.status < 400) {
      const next = new URL(res.headers.get('location'), url);
      if (next.origin !== new URL(env.proxyUrl).origin) return { kind: 'callback', location: next.toString(), redirectUri };
      url = next.toString();
      continue;
    }
    assert.equal(res.status, 200, `authorize answered ${res.status}`);
    const html = await res.text();
    return { kind: parseLoginForm(html) ? 'form' : 'other', redirectUri };
  }
  throw new Error('authorize redirected too often');
}

for (const [pool, who, logoutUri] of [['user', 'visitor', `${env.appOrigin}/`], ['admin', 'admin', `${env.appOrigin}/admin/login`]]) {
  test(`AC-8 ${who}: the session cookie is reused until logout, then the login form is shown again`, async () => {
    const jar = await loginKeepingCookies(pool, who);
    assert.ok(jar.header().includes('cognito='), `${who}: the login did not set the session cookie`);

    // without logout: the next authorize signs in silently
    const again = await authorizeWith(pool, jar);
    assert.equal(again.kind, 'callback', `${who}: with the session cookie authorize must lead to the app, got ${again.kind}`);
    assert.ok(again.location.startsWith(again.redirectUri), `${who}: authorize led to an unexpected address`);
    assert.ok(new URL(again.location).searchParams.get('code'), `${who}: no code in the silent sign-in`);

    // logout through the proxy, apply the returned cookie like the browser
    const out = await request(env, 'GET', `/logout?logout_uri=${encodeURIComponent(logoutUri)}`, { headers: { cookie: jar.header() } });
    assert.equal(out.status, 302, `${who}: logout answered ${out.status}`);
    assert.equal(out.headers.location, logoutUri, `${who}: logout redirected to an unexpected address`);
    const setCookies = [].concat(out.headers['set-cookie'] ?? []);
    assert.ok(setCookies.some((c) => /^cognito=;/.test(c) && /max-age=0/i.test(c)), `${who}: logout did not delete the session cookie`);
    jar.absorb(setCookies);
    assert.ok(!jar.header().includes('cognito='), `${who}: the session cookie is still in the jar`);

    const next = await authorizeWith(pool, jar);
    assert.equal(next.kind, 'form', `${who}: after logout the login form must be shown, got ${next.kind}`);
  });
}

test('AC-8 logout with a foreign logout_uri is refused', async () => {
  for (const target of [
    'https://evil.example/', 'http://evil.example/', `${env.appOrigin}.evil.example/`, `${env.appOrigin}@evil.example/`,
    `${env.appOrigin}/other`, '//evil.example/', 'javascript:alert(1)', '',
  ]) {
    const res = await request(env, 'GET', `/logout?logout_uri=${encodeURIComponent(target)}`);
    assert.equal(res.status, 400, `logout_uri "${target}": expected 400, got ${res.status}`);
    assert.equal(res.headers.location, undefined, `logout_uri "${target}": must not redirect`);
    assert.equal(res.headers['set-cookie'], undefined, `logout_uri "${target}": must not touch cookies`);
  }
  const none = await request(env, 'GET', '/logout');
  assert.equal(none.status, 400, 'logout without logout_uri');
});
