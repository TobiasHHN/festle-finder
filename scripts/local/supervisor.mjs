// Supervisor of the local app (feature 018, T-6). Started by scripts/local/up.sh in the foreground.
// Starts the Go API, the proxy and the Expo web server, waits until each is ready, prints the app URL
// and the test logins, and ends everything on Ctrl+C, on a failed start or when a child crashes.
// Built-in modules only.
//
// Cleanup has exactly one owner at a time: up.sh until it starts this process, this process afterwards.
// This process ends the process trees of its own children (in reverse start order), deletes
// logins.json, and then runs scripts/emulator/down.sh, but only if LOCAL_EMULATOR_OWNED=1 (this run
// started the emulator). An emulator that was running before is never touched.
//
// Settings (environment, set by up.sh):
//   LOCAL_REPO_ROOT, LOCAL_APP_DIR (.emulator/app-<port>: logs, api binary, logins.json), LOCAL_API_BIN,
//   LOCAL_BASH (bash used to run emulator/down.sh), LOCAL_EMULATOR_OWNED (1|0), EMULATOR_PORT,
//   LOCAL_PREP_SECONDS (optional), LOCAL_PROXY_PORT (8082), LOCAL_API_PORT (8083), APP_ORIGIN (http://localhost:8081),
//   EMU_ENDPOINT, EMU_CA_FILE, EMU_CREDENTIALS_FILE, GATEWAY_URL, API_URL, IMAGE_BUCKET, AWS_REGION,
//   TABLE_NAME, USER_POOL_ID, ADMIN_POOL_ID, USER_POOL_CLIENT_ID, ADMIN_POOL_CLIENT_ID and the AWS_*
//   emulator settings of scripts/emulator/lib.sh (emu_env), which only the API receives.
// The console's Ctrl+C must not reach the children, so they cannot die halfway in an uncontrolled order;
// this process ends them. POSIX: children are detached (own process group). Windows: "detached" would mean
// DETACHED_PROCESS, a child without console, and every console program it starts (Expo's workers, ...) would
// open a new visible console window. So there the children are NOT detached and get a hidden console of their
// own (CREATE_NO_WINDOW, which libuv sets for windowsHide only if no stdio entry is an inherited handle) that
// their descendants inherit. Hence on Windows the output of API and proxy comes through pipes and this process
// appends it to the log files. Non-detached children are in a kill-on-close job of this process.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { seed } from './seed.mjs';

const IS_WIN = process.platform === 'win32';
export const EXPO_PORT = 8081;

// ---------- small helpers ----------

export function httpStatus(url, timeoutMs = 3000, headers = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    try {
      const req = http.get(url, { headers, timeout: timeoutMs, agent: false }, (res) => {
        res.resume();
        res.on('end', () => finish(res.statusCode));
        res.on('error', () => finish(0));
      });
      req.on('timeout', () => { req.destroy(); finish(0); });
      req.on('error', () => finish(0));
    } catch {
      finish(0);
    }
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function tailOfFile(file, lines = 15) {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const len = Math.min(size, 16384);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      return buf.toString('utf8').split(/\r?\n/).filter((l) => l !== '').slice(-lines);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return [];
  }
}

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// ---------- settings and child definitions (pure, tested) ----------

const OWN_NAMES = /^(AWS_|EMU_|LOCAL_|EXPO_PUBLIC_|TABLE_NAME$|IMAGE_BUCKET$|USER_POOL_|ADMIN_POOL_|GATEWAY_URL$|API_URL$|APP_ORIGIN$|PORT$|LISTEN_HOST$|DYNAMODB_ENDPOINT$|CI$|BROWSER$|NO_COLOR$)/i; // NO_COLOR: Expo's workers print a warning for every worker when it meets FORCE_COLOR

// Environment every child gets: the caller's own, without any of the settings of this tool.
export function baseEnv(env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && !OWN_NAMES.test(k)) out[k] = v;
  return out;
}

function pick(env, names) {
  const out = {};
  for (const n of names) if (env[n] !== undefined && env[n] !== '') out[n] = env[n];
  return out;
}

export function loadSettings(env = process.env) {
  const need = (n) => {
    const v = env[n];
    if (v === undefined || v === '') throw new Error(`${n} is not set`);
    return v;
  };
  const port = (n, d) => {
    const v = Number(env[n] || d);
    if (!Number.isInteger(v) || v < 1024 || v > 65535) throw new Error(`${n} is invalid`);
    return v;
  };
  const proxyPort = port('LOCAL_PROXY_PORT', 8082);
  const apiPort = port('LOCAL_API_PORT', 8083);
  if (new Set([EXPO_PORT, proxyPort, apiPort]).size !== 3) throw new Error('ports of Expo, proxy and API must differ');
  return {
    repoRoot: need('LOCAL_REPO_ROOT'),
    appDir: need('LOCAL_APP_DIR'),
    apiBin: need('LOCAL_API_BIN'),
    bash: env.LOCAL_BASH || 'bash',
    owned: env.LOCAL_EMULATOR_OWNED === '1',
    emulatorPort: env.EMULATOR_PORT || '9297',
    proxyPort,
    apiPort,
    appOrigin: env.APP_ORIGIN || `http://localhost:${EXPO_PORT}`,
    userClientId: need('USER_POOL_CLIENT_ID'),
    adminClientId: need('ADMIN_POOL_CLIENT_ID'),
    prepSeconds: Number(env.LOCAL_PREP_SECONDS) || 0, // time spent by up.sh before this process started
  };
}

export function childSpecs(s, env = process.env) {
  const base = baseEnv(env);
  const proxyUrl = `http://localhost:${s.proxyPort}`;
  const api = {
    name: 'api',
    command: s.apiBin,
    args: [],
    cwd: s.appDir,
    env: {
      ...base,
      ...pick(env, ['AWS_ENDPOINT_URL', 'AWS_SHARED_CREDENTIALS_FILE', 'AWS_CONFIG_FILE', 'AWS_CA_BUNDLE', 'AWS_REGION',
        'AWS_DEFAULT_REGION', 'AWS_EC2_METADATA_DISABLED', 'AWS_DISABLE_HOST_PREFIX_INJECTION']),
      LISTEN_HOST: '127.0.0.1',
      PORT: String(s.apiPort),
      ...pick(env, ['TABLE_NAME', 'IMAGE_BUCKET', 'USER_POOL_ID', 'ADMIN_POOL_ID']),
    },
    logFile: path.join(s.appDir, 'api.log'),
    ready: { label: `GET /health on 127.0.0.1:${s.apiPort}`, timeoutMs: 30000, check: async () => (await httpStatus(`http://127.0.0.1:${s.apiPort}/health`)) === 200 },
  };
  const proxy = {
    name: 'proxy',
    command: process.execPath,
    args: [path.join(s.repoRoot, 'scripts', 'local', 'proxy.mjs')],
    cwd: s.repoRoot,
    env: {
      ...base,
      ...pick(env, ['EMU_ENDPOINT', 'EMU_CA_FILE', 'EMU_CREDENTIALS_FILE', 'GATEWAY_URL', 'API_URL', 'IMAGE_BUCKET', 'AWS_REGION', 'APP_ORIGIN']),
      LOCAL_PROXY_PORT: String(s.proxyPort),
    },
    logFile: path.join(s.appDir, 'proxy.log'),
    ready: { label: `GET /health through the gateway on 127.0.0.1:${s.proxyPort}`, timeoutMs: 30000, check: async () => (await httpStatus(`http://127.0.0.1:${s.proxyPort}/health`, 5000, { host: `127.0.0.1:${s.proxyPort}` })) === 200 },
  };
  const expo = {
    name: 'expo',
    command: process.execPath,
    args: [path.join('node_modules', 'expo', 'bin', 'cli'), 'start', '--web', '--localhost', '--port', String(EXPO_PORT)],
    cwd: path.join(s.repoRoot, 'frontend'),
    // No AWS_* and no emulator credentials; every EXPO_PUBLIC_* value is set here, so frontend/.env has no say.
    env: {
      ...base,
      EXPO_PUBLIC_USE_MOCKS: 'false',
      EXPO_PUBLIC_API_URL: proxyUrl,
      EXPO_PUBLIC_COGNITO_USER_DOMAIN: proxyUrl,
      EXPO_PUBLIC_COGNITO_USER_CLIENT_ID: s.userClientId,
      EXPO_PUBLIC_COGNITO_ADMIN_DOMAIN: proxyUrl,
      EXPO_PUBLIC_COGNITO_ADMIN_CLIENT_ID: s.adminClientId,
      EXPO_PUBLIC_IMAGE_BASE_URL: proxyUrl,
      EXPO_PUBLIC_CLOUDFRONT_DOMAIN: '',
      EXPO_NO_TELEMETRY: '1',
      BROWSER: 'none', // the supervisor prints the URL, nothing opens by itself
    },
    pipe: true, // output goes to the terminal; stdout is no TTY, so Expo runs without keyboard shortcuts
    ready: { label: `GET / on localhost:${EXPO_PORT}`, timeoutMs: 180000, check: async () => (await httpStatus(`http://localhost:${EXPO_PORT}/`, 10000)) === 200 },
  };
  return [api, proxy, expo];
}

// ---------- supervision ----------

// cfg: { children: [{name, command, args, cwd, env, logFile?|pipe?, ready:{check,timeoutMs,label}}],
//        afterProxyReady?: async () => void   (hook for the seed step, T-8),
//        summary?: () => string, removeFiles?: string[],
//        cleanup?: {command, args, env, cwd}, emulatorOwned?: boolean,
//        out?, err?, installSignals?: boolean, graceMs?: number, pollMs?: number,
//        logViaPipe?: boolean   (children's log files are written by this process; default: on Windows) }
// Resolves with the exit code: 0 after a stop by the user, 1 after a failed start or a crash.
export function supervise(cfg) {
  const out = cfg.out ?? process.stdout;
  const err = cfg.err ?? process.stderr;
  const graceMs = cfg.graceMs ?? 5000;
  const pollMs = cfg.pollMs ?? 300;
  const say = (m) => out.write(`[local] ${m}\n`);
  const started = [];
  let stopping = false;
  let exitCode = 0;
  let stopPromise = null;
  let finish;
  const finished = new Promise((r) => { finish = r; });
  const logPipes = cfg.logViaPipe ?? IS_WIN; // log files are written by this process (Windows, see header)

  function lineSink(c, stream, dest) {
    let buf = '';
    stream.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '');
        buf = buf.slice(i + 1);
        c.ring.push(line);
        if (c.ring.length > 30) c.ring.shift();
        dest.write(`[${c.name}] ${line}\n`);
      }
    });
    stream.on('error', () => {});
  }

  function tailOf(c) {
    const lines = c.logFile ? tailOfFile(c.logFile, 15) : c.ring.slice(-15);
    return lines.length ? `last lines of ${c.name}${c.logFile ? ` (${c.logFile})` : ''}:\n${lines.map((l) => `    ${l}`).join('\n')}` : `${c.name} printed nothing${c.logFile ? ` (log: ${c.logFile})` : ''}`;
  }

  function spawnChild(spec) {
    const c = { name: spec.name, spec, logFile: spec.logFile, ring: [], exited: false, code: null, logFd: null, proc: null };
    let stdio = ['ignore', 'pipe', 'pipe'];
    const logViaPipe = !!spec.logFile && logPipes;
    if (spec.logFile) {
      fs.mkdirSync(path.dirname(spec.logFile), { recursive: true });
      c.logFd = fs.openSync(spec.logFile, 'a', 0o600);
      if (!logViaPipe) stdio = ['ignore', c.logFd, c.logFd];
    }
    c.proc = spawn(spec.command, spec.args ?? [], { cwd: spec.cwd, env: spec.env, stdio, detached: !IS_WIN, windowsHide: true });
    c.closed = new Promise((r) => { c.proc.once('close', r); c.proc.once('error', r); });
    if (logViaPipe) {
      // synchronous appends: what the child printed is in the file before tailOf reads it
      for (const stream of [c.proc.stdout, c.proc.stderr]) {
        stream.on('data', (d) => { if (c.logFd !== null) { try { fs.writeSync(c.logFd, d); } catch { /* disk full or closed */ } } });
        stream.on('error', () => {});
      }
    } else if (!spec.logFile) {
      lineSink(c, c.proc.stdout, out);
      lineSink(c, c.proc.stderr, err);
    }
    c.proc.on('error', (e) => {
      c.exited = true;
      c.code = -1;
      requestStop(1, `[local] ${c.name} could not be started: ${e.message}`);
    });
    c.proc.on('exit', async (code, signal) => {
      c.exited = true;
      c.code = code ?? signal;
      if (stopping) return;
      // Output piped by the child may still be on its way (also true for Expo's ring); a grandchild holding the pipe open must not block.
      if (logViaPipe || !spec.logFile) await Promise.race([c.closed, sleep(500)]);
      requestStop(1, `[local] ${c.name} stopped unexpectedly (${signal ? `signal ${signal}` : `exit code ${code}`}).\n${tailOf(c)}`);
    });
    started.push(c);
    return c;
  }

  function waitExit(c, ms) {
    return new Promise((resolve) => {
      if (c.exited) return resolve(true);
      const t = setTimeout(() => resolve(c.exited), ms);
      c.proc.once('exit', () => { clearTimeout(t); resolve(true); });
    });
  }

  async function killTree(c) {
    const pid = c.proc?.pid;
    if (!pid) return;
    if (IS_WIN) {
      if (!c.exited) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      await waitExit(c, 5000);
      return;
    }
    try { process.kill(-pid, 'SIGTERM'); } catch { /* group gone */ }
    await waitExit(c, graceMs);
    const until = Date.now() + graceMs;
    while (Date.now() < until && groupAlive(pid)) await sleep(50);
    try { process.kill(-pid, 'SIGKILL'); } catch { /* nothing left */ }
    await waitExit(c, 2000);
  }
  const groupAlive = (pid) => { try { process.kill(-pid, 0); return true; } catch { return false; } };

  function killTreeSync(c) {
    const pid = c.proc?.pid;
    if (!pid || c.exited) return;
    if (IS_WIN) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } }
  }

  function runCleanup() {
    const cl = cfg.cleanup;
    return new Promise((resolve) => {
      let p;
      try {
        p = spawn(cl.command, cl.args ?? [], { cwd: cl.cwd, env: cl.env ?? process.env, stdio: 'inherit', detached: true, windowsHide: true });
      } catch (e) {
        err.write(`[local] cleanup command failed: ${e.message}\n`);
        return resolve();
      }
      p.on('error', (e) => { err.write(`[local] cleanup command failed: ${e.message}\n`); resolve(); });
      p.on('exit', (code) => {
        if (code !== 0) err.write(`[local] cleanup command exited with code ${code}\n`);
        resolve();
      });
    });
  }

  function requestStop(code, message) {
    if (stopPromise) return stopPromise;
    stopping = true;
    exitCode = code;
    if (message) err.write(`${message}\n`);
    say('stopping ...');
    stopPromise = (async () => {
      for (const c of [...started].reverse()) {
        try { await killTree(c); } catch (e) { err.write(`[local] could not end ${c.name}: ${e.message}\n`); }
        if (c.logFd !== null) { try { fs.closeSync(c.logFd); } catch { /* closed */ } c.logFd = null; }
      }
      for (const f of cfg.removeFiles ?? []) { try { fs.rmSync(f, { force: true }); } catch { /* not there */ } }
      if (cfg.cleanup && cfg.emulatorOwned) {
        say('removing the emulator started by this run ...');
        await runCleanup();
      } else if (cfg.cleanup) {
        say('the emulator was running before and keeps running.');
      }
      say('stopped.');
    })()
      .catch((e) => err.write(`[local] cleanup error: ${e.message}\n`))
      .then(() => {
        removeHandlers();
        finish(exitCode);
      });
    return stopPromise;
  }

  async function waitReady(c) {
    const { check, timeoutMs, label } = c.spec.ready;
    const deadline = Date.now() + timeoutMs;
    while (!stopping) {
      if (c.exited) throw new Error(`${c.name} exited during start (code ${c.code}).\n${tailOf(c)}`);
      if (await check()) return;
      if (Date.now() > deadline) throw new Error(`${c.name} not ready after ${Math.round(timeoutMs / 1000)}s (${label}).\n${tailOf(c)}`);
      await sleep(pollMs);
    }
  }

  // signals
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'];
  const onSignal = (sig) => {
    if (stopping) {
      say('already stopping, please wait ...');
      return;
    }
    say(`${sig} received`);
    requestStop(0);
  };
  const handlers = [];
  const onExit = () => { for (const c of started) killTreeSync(c); };
  const onFatal = (e) => { requestStop(1, `[local] internal error: ${e?.stack ?? e}`); };
  function removeHandlers() {
    for (const [s, h] of handlers) process.removeListener(s, h);
    handlers.length = 0;
    process.removeListener('exit', onExit);
    process.removeListener('uncaughtException', onFatal);
  }
  if (cfg.installSignals !== false) {
    for (const s of signals) {
      const h = () => onSignal(s);
      try { process.on(s, h); handlers.push([s, h]); } catch { /* signal not available here */ }
    }
    process.on('exit', onExit);
    process.on('uncaughtException', onFatal);
  }

  (async () => {
    const t0 = Date.now();
    const byName = {};
    for (const spec of cfg.children) {
      if (stopping) return;
      byName[spec.name] = spawnChild(spec);
    }
    const waits = cfg.children.map((s) => byName[s.name]).filter(Boolean).map((c) => waitReady(c).then(() => { if (!stopping) say(`${c.name} ready`); }));
    const apiProxy = Promise.all(['api', 'proxy'].map((n) => waits[cfg.children.findIndex((s) => s.name === n)]).filter(Boolean))
      .then(async () => { if (!stopping && cfg.afterProxyReady) await cfg.afterProxyReady(); }); // hook: seed step (T-8)
    const rest = waits.filter((_, i) => !['api', 'proxy'].includes(cfg.children[i].name));
    await Promise.all([apiProxy, ...rest]);
    if (stopping) return;
    out.write(`${cfg.summary ? cfg.summary(Math.round((Date.now() - t0) / 1000)) : ''}\n`);
  })().catch((e) => requestStop(1, `[local] start failed: ${e.message}`));

  return finished;
}

// ---------- production wiring ----------

function readLogins(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function formatSummary(s, logins, seconds, seedInfo = null) {
  const lines = [
    '',
    `Local app is running (started in ${seconds + (s.prepSeconds || 0)}s: ${s.prepSeconds || 0}s preparation, ${seconds}s processes).`,
    `  App:    ${s.appOrigin}`,
    `  Proxy:  http://localhost:${s.proxyPort}    API: http://127.0.0.1:${s.apiPort}    Emulator: https://127.0.0.1:${s.emulatorPort}`,
    `  Logs:   ${path.join(s.appDir, 'api.log')}, ${path.join(s.appDir, 'proxy.log')} (Expo: this terminal)`,
    '  Test logins (new passwords on every start):',
  ];
  if (logins) {
    for (const role of ['visitor', 'organizer', 'applicant', 'admin']) {
      const l = logins[role];
      if (l) lines.push(`    ${role.padEnd(10)} ${l.email}   ${l.password}`);
    }
  } else {
    lines.push('    (logins file not readable)');
  }
  if (seedInfo) lines.push(`  Sample data: ${seedInfo}`);
  lines.push('  Press Ctrl+C to stop everything this command started.', '');
  return lines.join('\n');
}

async function main() {
  const owned = process.env.LOCAL_EMULATOR_OWNED === '1';
  let s;
  try {
    s = loadSettings();
  } catch (e) {
    process.stderr.write(`[local] ${e.message}\n`);
    if (owned) {
      // settings are broken, but the emulator of this run must still go
      const bash = process.env.LOCAL_BASH || 'bash';
      const root = process.env.LOCAL_REPO_ROOT;
      if (root) spawnSync(bash, [path.join(root, 'scripts', 'emulator', 'down.sh')], { stdio: 'inherit' });
    }
    process.exit(1);
  }
  const loginsFile = path.join(s.appDir, 'logins.json');
  let seedInfo = null;
  const cfg = {
    children: childSpecs(s),
    removeFiles: [loginsFile],
    emulatorOwned: s.owned,
    cleanup: { command: s.bash, args: [path.join(s.repoRoot, 'scripts', 'emulator', 'down.sh')], cwd: s.repoRoot, env: process.env },
    // Sample data through the proxy once API and proxy are ready, before the summary; a thrown error stops the start.
    afterProxyReady: async () => {
      const logins = readLogins(loginsFile);
      if (!logins) throw new Error('seed: the logins file is not readable');
      const t = Date.now();
      const r = await seed({
        proxyUrl: `http://localhost:${s.proxyPort}`, appOrigin: s.appOrigin, userClientId: s.userClientId, adminClientId: s.adminClientId, logins,
      });
      seedInfo = `${r.events} events (${r.created} new), image ${r.image}, ${Math.round((Date.now() - t) / 1000)}s`;
    },
    summary: (seconds) => formatSummary(s, readLogins(loginsFile), seconds, seedInfo),
  };
  const code = await supervise(cfg);
  process.exit(code);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
