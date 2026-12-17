// AC-12: the local app is reachable on this machine only (127.0.0.1), and the proxy checks the Host header.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import { loadEnv, request } from './env.mjs';

const env = loadEnv();

// 'open' (accepted), 'refused', or 'silent' (timeout: nothing answers, which also means not reachable)
function probe(host, port, ms = 3000) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (r) => { s.destroy(); resolve(r); };
    s.setTimeout(ms, () => done('silent'));
    s.on('connect', () => done('open'));
    s.on('error', (e) => done(e.code === 'ECONNREFUSED' ? 'refused' : `error:${e.code}`));
  });
}

function ownAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) out.push({ name, address: a.address });
    }
  }
  return out;
}

test('AC-12 Expo, proxy and API answer on 127.0.0.1 and refuse on the network address of this machine', async (t) => {
  const ports = [['Expo web', env.expoPort], ['proxy', env.proxyPort], ['API', env.apiPort]];
  for (const [what, port] of ports) {
    assert.equal(await probe('127.0.0.1', port), 'open', `${what} (port ${port}) does not answer on 127.0.0.1`);
  }
  const addrs = ownAddresses();
  if (addrs.length === 0) {
    const msg = 'SKIPPED the network address check: this machine has no non-loopback IPv4 address';
    process.stdout.write(`# ${msg}\n`);
    t.skip(msg);
    return;
  }
  for (const { name, address } of addrs) {
    for (const [what, port] of ports) {
      const r = await probe(address, port);
      assert.ok(r === 'refused' || r === 'silent', `${what} (port ${port}) is reachable on ${address} (${name}): ${r}`);
    }
    const emu = await probe(address, env.emulatorPort);
    t.diagnostic(`${name} ${address}: Expo, proxy and API refused; emulator port ${env.emulatorPort}: ${emu}`);
  }
});

test('AC-12 the proxy accepts only localhost and 127.0.0.1 with its own port as Host', async () => {
  const own = env.proxyPort;
  for (const host of [`localhost:${own}`, `127.0.0.1:${own}`]) {
    const r = await request(env, 'GET', '/health', { host });
    assert.equal(r.status, 200, `Host ${host}: expected 200, got ${r.status}`);
  }
  const bad = [
    'evil.example', `evil.example:${own}`, `localhost:${own}.evil.example`, `localhost.evil.example:${own}`, 'localhost', '127.0.0.1',
    `localhost:${env.expoPort}`, `localhost:${env.apiPort}`, `0.0.0.0:${own}`, `[::1]:${own}`, `LOCALHOST:${own}x`,
  ];
  for (const host of bad) {
    for (const p of ['/health', '/events', '/images/x.png', '/oauth2/authorize', '/logout?logout_uri=x', '/_local/upload']) {
      const r = await request(env, p === '/_local/upload' ? 'POST' : 'GET', p, { host, body: p === '/_local/upload' ? 'x' : undefined });
      assert.equal(r.status, 403, `Host ${host} on ${p}: expected 403, got ${r.status}`);
    }
  }
});
