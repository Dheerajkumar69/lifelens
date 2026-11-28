/**
 * Mobile Native Integration Gaps Verification Suite (Section 7.1 - 7.5)
 *
 * Verifies:
 *   7.1 react-native-health dependency, app.json config plugin, healthKitBridge aggregation & iOS routing
 *   7.2 Android READ_SMS runtime permission flow, privacy rationale & denial handling
 *   7.3 Voice recording Expo Go / dev-build capability detection & Web MediaRecorder MIME negotiation
 *   7.4 OS-managed background fetch task registration, execution & iOS UIBackgroundModes: ["fetch"]
 *   7.5 Web IndexedDB outbox quota checks, QuotaExceededError handling & reactive pending count
 */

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

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, beforeEach } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  mapHealthKitSleepValue,
  aggregateHealthKitRecords,
  getHealthKitStatus,
  requestHealthKitPermissions,
  readHealthKitDays,
} from '../src/services/healthKitBridge.ts';
import { syncHealthMetrics } from '../src/services/healthSyncService.ts';
import {
  SMS_PERMISSION_RATIONALE,
  checkSmsPermissionStatus,
  requestSmsRuntimePermission,
  getSmsDenialExplanation,
} from '../src/services/smsPermissionService.ts';
import {
  evaluateVoiceRecordingCapability,
  getPreferredWebAudioMimeType,
} from '../src/services/voiceCapability.ts';
import {
  LIFELENS_BACKGROUND_SYNC_TASK,
  executeBackgroundSyncPass,
  getBackgroundSyncStatus,
  registerBackgroundSyncTask,
  unregisterBackgroundSyncTask,
} from '../src/services/backgroundSyncTask.ts';
import {
  checkStorageQuota,
  assertStorageQuota,
  OfflineStorageQuotaError,
} from '../src/services/webOutboxDb.ts';
import { offlineSyncService } from '../src/services/offlineSyncService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIR = path.resolve(__dirname, '..');

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

describe('7.1 iOS HealthKit Integration (react-native-health)', () => {
  it('package.json includes react-native-health and app.json declares its config plugin', () => {
    const pkg = readJson(path.join(FRONTEND_DIR, 'package.json'));
    const appJson = readJson(path.join(FRONTEND_DIR, 'app.json'));

    assert.ok(pkg.dependencies['react-native-health'], 'react-native-health must be in dependencies');
    assert.ok(
      Array.isArray(appJson.expo.plugins) && appJson.expo.plugins.includes('react-native-health'),
      'app.json plugins must include react-native-health'
    );
    assert.ok(
      appJson.expo.ios?.infoPlist?.NSHealthShareUsageDescription,
      'NSHealthShareUsageDescription must be configured'
    );
  });

  it('maps Apple HealthKit sleep sample values to LifeLens sleep stages', () => {
    assert.equal(mapHealthKitSleepValue('AWAKE'), 'AWAKE');
    assert.equal(mapHealthKitSleepValue('INBED'), 'IN_BED');
    assert.equal(mapHealthKitSleepValue('DEEP'), 'DEEP');
    assert.equal(mapHealthKitSleepValue('REM'), 'REM');
    assert.equal(mapHealthKitSleepValue('CORE'), 'CORE');
    assert.equal(mapHealthKitSleepValue('ASLEEP'), 'CORE');
  });

  it('aggregates HealthKit step, sleep, active energy, exercise, and resting HR samples by day', () => {
    const metrics = aggregateHealthKitRecords({
      stepSamples: [
        { startDate: '2026-11-27T08:00:00.000Z', endDate: '2026-11-27T09:00:00.000Z', value: 4200 },
        { startDate: '2026-11-27T18:00:00.000Z', endDate: '2026-11-27T19:00:00.000Z', value: 3100 },
      ],
      sleepSamples: [
        { startDate: '2026-11-27T01:00:00.000Z', endDate: '2026-11-27T03:00:00.000Z', value: 'CORE' },
        { startDate: '2026-11-27T03:00:00.000Z', endDate: '2026-11-27T04:30:00.000Z', value: 'DEEP' },
        { startDate: '2026-11-27T04:30:00.000Z', endDate: '2026-11-27T06:00:00.000Z', value: 'REM' },
      ],
      activeEnergySamples: [
        { startDate: '2026-11-27T12:00:00.000Z', endDate: '2026-11-27T12:30:00.000Z', value: 320 },
      ],
      exerciseTimeSamples: [
        { startDate: '2026-11-27T12:00:00.000Z', endDate: '2026-11-27T12:30:00.000Z', value: 35 },
      ],
      restingHrSamples: [
        { startDate: '2026-11-27T07:00:00.000Z', endDate: '2026-11-27T07:01:00.000Z', value: 62 },
        { startDate: '2026-11-27T07:05:00.000Z', endDate: '2026-11-27T07:06:00.000Z', value: 64 },
      ],
    });

    assert.equal(metrics.length, 1);
    assert.equal(metrics[0].steps, 7300);
    assert.equal(metrics[0].sleepSamples.length, 3);
    assert.equal(metrics[0].caloriesBurned, 320);
    assert.equal(metrics[0].activeMinutes, 35);
    assert.equal(metrics[0].restingHeartRate, 63);
  });

  it('initializes HealthKit permissions and reads daily records through driver', async () => {
    let initializedWith = null;
    const mockDriver = {
      Constants: { Permissions: { StepCount: 'StepCount', SleepAnalysis: 'SleepAnalysis' } },
      isAvailable: (cb) => cb(null, true),
      initHealthKit: (perms, cb) => {
        initializedWith = perms;
        cb(null);
      },
      getDailyStepCountSamples: (_opts, cb) =>
        cb(null, [
          { startDate: '2026-11-27T10:00:00.000Z', endDate: '2026-11-27T11:00:00.000Z', value: 5500 },
        ]),
      getSleepSamples: (_opts, cb) => cb(null, []),
      getActiveEnergyBurned: (_opts, cb) => cb(null, []),
      getAppleExerciseTime: (_opts, cb) => cb(null, []),
      getRestingHeartRateSamples: (_opts, cb) => cb(null, []),
    };

    const status = await getHealthKitStatus(mockDriver);
    assert.equal(status.status, 'AVAILABLE');

    const perm = await requestHealthKitPermissions(mockDriver);
    assert.equal(perm.granted, true);
    assert.ok(initializedWith.permissions.read.includes('StepCount'));

    const days = await readHealthKitDays(1, mockDriver);
    assert.equal(days.length, 1);
    assert.equal(days[0].steps, 5500);
  });

  it('routes syncHealthMetrics to iOS HealthKit sync when platform is ios', async () => {
    let calledDays = 0;
    const res = await syncHealthMetrics(undefined, false, {
      platformOverride: 'ios',
      iosSyncFn: async (days) => {
        calledDays = days;
        return {
          success: true,
          records_ingested: 1,
          records_deduplicated: 0,
          daily_entries_updated: 1,
          message: 'ok',
        };
      },
    });
    assert.equal(calledDays, 1);
    assert.equal(res.records_ingested, 1);
  });
});

describe('7.2 Android READ_SMS Runtime Permission Flow', () => {
  it('provides privacy-first rationale bullets', () => {
    assert.ok(SMS_PERMISSION_RATIONALE.title.length > 0);
    assert.ok(
      SMS_PERMISSION_RATIONALE.privacyBullets.some((b) => b.includes('100% On-Device')),
      'Rationale must emphasize on-device privacy'
    );
  });

  it('returns granted when permission is already granted or granted on prompt', async () => {
    const mockDriver = {
      PERMISSIONS: { READ_SMS: 'android.permission.READ_SMS' },
      RESULTS: { GRANTED: 'granted', DENIED: 'denied', NEVER_ASK_AGAIN: 'never_ask_again' },
      check: async () => false,
      request: async () => 'granted',
    };

    const statusBefore = await checkSmsPermissionStatus(mockDriver);
    assert.equal(statusBefore, 'denied');

    const res = await requestSmsRuntimePermission(mockDriver);
    assert.equal(res.granted, true);
    assert.equal(res.status, 'granted');
  });

  it('handles denied and never_ask_again (blocked) gracefully with clear explanation', async () => {
    const deniedDriver = {
      PERMISSIONS: { READ_SMS: 'android.permission.READ_SMS' },
      RESULTS: { GRANTED: 'granted', DENIED: 'denied', NEVER_ASK_AGAIN: 'never_ask_again' },
      check: async () => false,
      request: async () => 'denied',
    };
    const deniedRes = await requestSmsRuntimePermission(deniedDriver);
    assert.equal(deniedRes.granted, false);
    assert.equal(deniedRes.status, 'denied');
    assert.match(deniedRes.message, /disabled/i);

    const blockedDriver = {
      ...deniedDriver,
      request: async () => 'never_ask_again',
    };
    const blockedRes = await requestSmsRuntimePermission(blockedDriver);
    assert.equal(blockedRes.granted, false);
    assert.equal(blockedRes.status, 'blocked');
    assert.match(blockedRes.message, /App Settings/i);
    assert.match(getSmsDenialExplanation('unavailable'), /CSV/i);
  });
});

describe('7.3 Voice Recording Capability & Web MediaRecorder Fallback', () => {
  it('adds eas development build scripts to package.json', () => {
    const pkg = readJson(path.join(FRONTEND_DIR, 'package.json'));
    assert.equal(pkg.scripts['build:dev:android'], 'eas build --profile development --platform android');
    assert.equal(pkg.scripts['build:dev:ios'], 'eas build --profile development --platform ios');
  });

  it('reports unsupported on Expo Go native and supported on Web with MediaRecorder', () => {
    const expoGoCap = evaluateVoiceRecordingCapability({
      platform: 'android',
      isExpoGo: true,
      hasNativeAudio: false,
    });
    assert.equal(expoGoCap.supported, false);
    assert.equal(expoGoCap.isExpoGo, true);
    assert.match(expoGoCap.reason, /eas build --profile development/);

    const webCap = evaluateVoiceRecordingCapability({
      platform: 'web',
      hasWebMediaRecorder: true,
    });
    assert.equal(webCap.supported, true);
    assert.equal(webCap.isExpoGo, false);
    assert.equal(webCap.reason, null);
  });

  it('negotiates preferred web audio MIME type safely', () => {
    const selected = getPreferredWebAudioMimeType();
    assert.ok(selected.mimeType.startsWith('audio/'));
    assert.ok(selected.extension === 'webm' || selected.extension === 'mp4');
  });
});

describe('7.4 OS-Managed Background Fetch Sync Task', () => {
  it('configures UIBackgroundModes: ["fetch"] and required background packages', () => {
    const pkg = readJson(path.join(FRONTEND_DIR, 'package.json'));
    const appJson = readJson(path.join(FRONTEND_DIR, 'app.json'));

    assert.ok(pkg.dependencies['expo-background-fetch']);
    assert.ok(pkg.dependencies['expo-task-manager']);
    assert.ok(
      appJson.expo.ios?.infoPlist?.UIBackgroundModes?.includes('fetch'),
      'iOS UIBackgroundModes must include fetch'
    );
  });

  it('registers, queries status, executes sync pass, and unregisters via drivers', async () => {
    let registeredTask = null;
    const mockTm = {
      defineTask: () => {},
      isTaskRegisteredAsync: async (name) => registeredTask === name,
    };
    const mockBf = {
      BackgroundFetchResult: { NoData: 1, NewData: 2, Failed: 3 },
      BackgroundFetchStatus: { Restricted: 1, Denied: 2, Available: 3 },
      getStatusAsync: async () => 3,
      registerTaskAsync: async (name) => {
        registeredTask = name;
      },
      unregisterTaskAsync: async (name) => {
        if (registeredTask === name) registeredTask = null;
      },
    };

    const didReg = await registerBackgroundSyncTask(900, {
      taskManager: mockTm,
      backgroundFetch: mockBf,
    });
    assert.equal(didReg, true);
    assert.equal(registeredTask, LIFELENS_BACKGROUND_SYNC_TASK);

    const status = await getBackgroundSyncStatus({ taskManager: mockTm, backgroundFetch: mockBf });
    assert.equal(status.available, true);
    assert.equal(status.registered, true);

    const resultNewData = await executeBackgroundSyncPass({
      syncHealth: async () => ({ records_ingested: 2 }),
      flushOutbox: async () => ({ succeeded: 1 }),
      backgroundFetch: mockBf,
    });
    assert.equal(resultNewData, 2);

    const resultNoData = await executeBackgroundSyncPass({
      syncHealth: async () => ({ records_ingested: 0 }),
      flushOutbox: async () => ({ succeeded: 0 }),
      backgroundFetch: mockBf,
    });
    assert.equal(resultNoData, 1);

    await unregisterBackgroundSyncTask({ taskManager: mockTm, backgroundFetch: mockBf });
    assert.equal(registeredTask, null);
  });
});

describe('7.5 IndexedDB Web Outbox, Quota Check & Reactive Pending Count', () => {
  beforeEach(async () => {
    await offlineSyncService.clearAll();
  });

  it('includes idb dependency in package.json', () => {
    const pkg = readJson(path.join(FRONTEND_DIR, 'package.json'));
    assert.ok(pkg.dependencies['idb'], 'idb must be listed in package.json dependencies');
  });

  it('checks storage quota and throws OfflineStorageQuotaError when space is exhausted', async () => {
    const okQuota = await checkStorageQuota(1024, async () => ({
      usage: 1024 * 1024,
      quota: 100 * 1024 * 1024,
    }));
    assert.equal(okQuota.supported, true);
    assert.equal(okQuota.hasSufficientSpace, true);

    await assert.rejects(
      () =>
        assertStorageQuota('{"test":"payload"}', async () => ({
          usage: 99 * 1024 * 1024,
          quota: 100 * 1024 * 1024,
        })),
      OfflineStorageQuotaError
    );
  });

  it('notifies outbox subscribers when mutations are enqueued and reconciled', async () => {
    const observedCounts = [];
    const unsub = offlineSyncService.subscribeToOutbox((count) => {
      observedCounts.push(count);
    });

    await offlineSyncService.enqueueMutation('/api/entries', 'POST', { mood: 8 }, 'user-1');
    assert.equal(await offlineSyncService.getPendingCount(), 1);

    await offlineSyncService.reconcilePendingMutations(async () => true);
    assert.equal(await offlineSyncService.getPendingCount(), 0);

    unsub();
    assert.ok(observedCounts.includes(1));
    assert.equal(observedCounts[observedCounts.length - 1], 0);
  });
});
