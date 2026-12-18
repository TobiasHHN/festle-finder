// Stress scenario (feature 012): ramping VUs, each request tagged with the active step.
import exec from 'k6/execution';
import { stressOptions, stepAt } from './config.js';
import { search, details, thinkTime } from './flow.js';

export const options = stressOptions;

const API_URL = (__ENV.API_URL || '').replace(/\/+$/, '');
if (!API_URL) {
  throw new Error('API_URL is not set (e.g. API_URL=https://xyz.execute-api.eu-central-1.amazonaws.com)');
}

export default function () {
  const elapsedSec = (Date.now() - exec.scenario.startTime) / 1000;
  const step = stepAt(elapsedSec);
  const ids = search(API_URL, step);
  if (ids.length > 0) {
    details(API_URL, ids[Math.floor(Math.random() * ids.length)], step);
  }
  thinkTime();
}
