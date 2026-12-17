// Last file of the run: the sample data is as 01-sample.test.mjs found it (compare counts), then the snapshot goes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  loadEnv, loginAs, listMine, listPendingRequests,
} from './env.mjs';

const env = loadEnv();
const snap = path.join(env.appDir, 'e2e-snapshot.json');

test('the sample data is unchanged after all checks (events, pending requests)', async (t) => {
  if (!fs.existsSync(snap)) {
    t.skip('no snapshot (01-sample.test.mjs did not run)');
    return;
  }
  const before = JSON.parse(fs.readFileSync(snap, 'utf8'));
  try {
    const organizer = (await loginAs(env, 'organizer')).idToken;
    const admin = (await loginAs(env, 'admin')).idToken;
    const events = (await listMine(env, organizer)).length;
    const pending = (await listPendingRequests(env, admin)).length;
    assert.equal(events, before.events, 'the number of sample events changed');
    if (before.pending !== undefined) assert.equal(pending, before.pending, 'the number of pending requests changed');
  } finally {
    fs.rmSync(snap, { force: true });
  }
});
