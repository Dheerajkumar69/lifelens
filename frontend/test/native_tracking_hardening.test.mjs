// Node test runner polyfills for the AsyncStorage web implementation.
if (typeof globalThis.window === 'undefined') {
  const memStore = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => (memStore.has(key) ? memStore.get(key) : null),
      setItem: (key, val) => memStore.set(key, String(val)),
      removeItem: (key) => memStore.delete(key),
      clear: () => memStore.clear(),
      get length() {
        return memStore.size;
      },
      key: (i) => Array.from(memStore.keys())[i] ?? null,
    },
  };
  globalThis.localStorage = globalThis.window.localStorage;
}

import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/asyncStorageMock.mjs';

import {
  calculateSleepDurationHours,
  parseClockTime,
  synthesizeUltradianSleepStages,
  recordNativeSleepSession,
} from '../src/services/nativeSleepService.ts';
import {
  getAutoTrackingStatus,
  startAutoTracking,
  stopAutoTracking,
} from '../src/services/autoTrackingService.ts';

test('sleep time parsing rejects impossible clock values', () => {
  assert.equal(parseClockTime('23:59'), 1439);
  assert.equal(parseClockTime('7:05'), 425);
  assert.equal(parseClockTime('24:00'), null);
  assert.equal(parseClockTime('12:60'), null);
  assert.equal(parseClockTime('not-a-time'), null);
  assert.equal(calculateSleepDurationHours('23:00', '23:00'), 0);
  assert.equal(calculateSleepDurationHours('bad', '07:00'), 0);
});

test('short sleep windows synthesize intervals that sum to the window', () => {
  const intervals = synthesizeUltradianSleepStages('2026-11-10', '23:50', '00:20', 0);
  const asleep = intervals.filter((i) => i.stage !== 'in_bed');
  const total = asleep.reduce((sum, i) => sum + i.duration_minutes, 0);
  assert.equal(total, 30);
  assert.ok(intervals.every((i) => new Date(i.end_time) > new Date(i.start_time)));
});

test('recordNativeSleepSession rejects invalid windows before syncing', async () => {
  await assert.rejects(
    recordNativeSleepSession({
      date: '2026-11-10',
      bedtime: '22:00',
      wakeTime: '22:00',
      sleepQuality: 4,
    }),
    /different/
  );
  await assert.rejects(
    recordNativeSleepSession({
      date: '2026-11-10',
      bedtime: '00:00',
      wakeTime: '17:00',
      sleepQuality: 4,
    }),
    /16 hours/
  );
  await assert.rejects(
    recordNativeSleepSession({
      date: '2026-11-10',
      bedtime: '23:00',
      wakeTime: '07:00',
      sleepQuality: 6,
    }),
    /quality/
  );
});

test('automatic tracking persists its enabled state and stops cleanly', async () => {
  assert.equal((await getAutoTrackingStatus()).enabled, false);
  try {
    await startAutoTracking();
    assert.equal((await getAutoTrackingStatus()).enabled, true);
  } finally {
    await stopAutoTracking();
  }
  assert.equal((await getAutoTrackingStatus()).enabled, false);
});
