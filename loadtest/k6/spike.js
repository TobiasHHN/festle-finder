// Spike scenario (feature 012): constant-rate burst, no think time.
import exec from 'k6/execution';
import { spikeOptions, SETUP_SEARCH } from './config.js';
import { search, details } from './flow.js';

export const options = spikeOptions;

const API_URL = (__ENV.API_URL || '').replace(/\/+$/, '');
if (!API_URL) {
  throw new Error('API_URL is not set (e.g. API_URL=https://xyz.execute-api.eu-central-1.amazonaws.com)');
}

const STEP = 'spike';

export function setup() {
  // Broad fixed query: a rotated set can match none of the seeded events.
  const ids = search(API_URL, 'setup', new Date(), SETUP_SEARCH);
  if (ids.length === 0) {
    throw new Error('search returned no events: seed first (loadtest/seed)');
  }
  return { ids };
}

export default function (data) {
  search(API_URL, STEP);
  if (exec.scenario.iterationInTest % 2 === 0) {
    details(API_URL, data.ids[Math.floor(Math.random() * data.ids.length)], STEP);
  }
}
