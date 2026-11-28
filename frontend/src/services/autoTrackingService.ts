/**
 * LifeLens Automatic Tracking Lifecycle
 *
 * Keeps the on-device tracker running while the app process is alive:
 * - Starts the native screen/unlock tracker.
 * - Flushes the offline mutation queue periodically and on foreground return.
 * - Remembers the user's choice so it resumes on the next launch.
 *
 * OS caveat: React Native cannot keep a JS timer alive after the OS suspends
 * or kills the app. Session data is persisted as it happens and replayed on
 * the next foreground, so nothing is lost, but real OS background execution
 * would need a native background task (not part of Expo Go).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { nativeScreenTracker } from '@/src/services/nativeScreenTracker';
import { syncOfflineMutations } from '@/src/services/api';
import {
  registerBackgroundSyncTask,
  unregisterBackgroundSyncTask,
} from '@/src/services/backgroundSyncTask';

const ENABLED_KEY = '@lifelens_auto_tracking_enabled';
const STARTED_AT_KEY = '@lifelens_auto_tracking_started_at';
const LAST_SYNC_KEY = '@lifelens_auto_tracking_last_sync';
const SYNC_INTERVAL_MS = 5 * 60 * 1000;

let timer: ReturnType<typeof setInterval> | null = null;
let appStateSubscription: { remove: () => void } | null = null;
let running = false;

export interface AutoTrackingStatus {
  enabled: boolean;
  startedAt: string | null;
  lastSyncAt: string | null;
}

interface AppStateModule {
  addEventListener: (type: 'change', handler: (state: string) => void) => { remove: () => void };
}

function getAppStateModule(): AppStateModule | null {
  try {
    const rn = require('react-native');
    return rn?.AppState ?? null;
  } catch {
    return null;
  }
}

export async function getAutoTrackingStatus(): Promise<AutoTrackingStatus> {
  const [enabled, startedAt, lastSyncAt] = await Promise.all([
    AsyncStorage.getItem(ENABLED_KEY),
    AsyncStorage.getItem(STARTED_AT_KEY),
    AsyncStorage.getItem(LAST_SYNC_KEY),
  ]);
  return {
    enabled: enabled === 'true',
    startedAt,
    lastSyncAt,
  };
}

async function flushQueuedChanges(): Promise<void> {
  try {
    await syncOfflineMutations();
  } catch {
    // Offline queue entries stay queued for the next attempt.
  }
  await AsyncStorage.setItem(LAST_SYNC_KEY, new Date().toISOString()).catch(() => {});
}

function startRuntime(): void {
  if (running) return;
  running = true;
  nativeScreenTracker.startTracking();

  timer = setInterval(() => {
    void flushQueuedChanges();
  }, SYNC_INTERVAL_MS);

  const appState = getAppStateModule();
  if (appState) {
    appStateSubscription = appState.addEventListener('change', (state) => {
      if (state === 'active') void flushQueuedChanges();
    });
  }
}

function stopRuntime(): void {
  if (!running) return;
  running = false;
  nativeScreenTracker.stopTracking();
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (appStateSubscription) {
    appStateSubscription.remove();
    appStateSubscription = null;
  }
}

export async function startAutoTracking(): Promise<AutoTrackingStatus> {
  const startedAt = new Date().toISOString();
  await AsyncStorage.multiSet([
    [ENABLED_KEY, 'true'],
    [STARTED_AT_KEY, startedAt],
  ]);
  startRuntime();
  await registerBackgroundSyncTask().catch(() => false);
  await flushQueuedChanges();
  return getAutoTrackingStatus();
}

export async function stopAutoTracking(): Promise<AutoTrackingStatus> {
  await AsyncStorage.setItem(ENABLED_KEY, 'false');
  stopRuntime();
  await unregisterBackgroundSyncTask().catch(() => {});
  return getAutoTrackingStatus();
}

/**
 * Called once when the authenticated app shell mounts.
 * Does nothing unless the user previously enabled tracking.
 */
export async function restoreAutoTracking(): Promise<boolean> {
  const status = await getAutoTrackingStatus();
  if (status.enabled) {
    startRuntime();
    await registerBackgroundSyncTask().catch(() => false);
  }
  return status.enabled;
}
