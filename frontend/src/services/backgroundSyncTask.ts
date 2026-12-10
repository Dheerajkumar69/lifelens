/**
 * OS-Managed Background Sync Task (Section 7.4)
 *
 * Uses `expo-background-fetch` + `expo-task-manager` so iOS (BGAppRefreshTask via
 * UIBackgroundModes: ["fetch"]) and Android (WorkManager) grant background execution
 * windows even after the app is suspended or terminated.
 *
 * Safe on Web, Expo Go, and Node test runners: native modules are lazily resolved.
 */

import { isNativePlatform } from '@/src/utils/platform';

export const LIFELENS_BACKGROUND_SYNC_TASK = 'lifelens-background-health-sync';
export const DEFAULT_BACKGROUND_SYNC_INTERVAL_SECONDS = 15 * 60; // 15 min OS minimum

export interface BackgroundSyncStatus {
  available: boolean;
  registered: boolean;
  reason?: string;
}

export interface BackgroundFetchDriver {
  BackgroundFetchResult: {
    NoData: number;
    NewData: number;
    Failed: number;
  };
  BackgroundFetchStatus: {
    Restricted: number;
    Denied: number;
    Available: number;
  };
  getStatusAsync: () => Promise<number | null>;
  registerTaskAsync: (
    taskName: string,
    options?: {
      minimumInterval?: number;
      stopOnTerminate?: boolean;
      startOnBoot?: boolean;
    }
  ) => Promise<void>;
  unregisterTaskAsync: (taskName: string) => Promise<void>;
}

export interface TaskManagerDriver {
  defineTask: (taskName: string, taskExecutor: () => Promise<number>) => void;
  isTaskRegisteredAsync: (taskName: string) => Promise<boolean>;
}

function getTaskManager(): TaskManagerDriver | null {
  if (!isNativePlatform()) return null;
  try {
     
    return require('expo-task-manager') as TaskManagerDriver;
  } catch {
    return null;
  }
}

function getBackgroundFetch(): BackgroundFetchDriver | null {
  if (!isNativePlatform()) return null;
  try {
     
    return require('expo-background-fetch') as BackgroundFetchDriver;
  } catch {
    return null;
  }
}

/**
 * Executes one background sync pass: syncs native health metrics and flushes offline outbox.
 */
export async function executeBackgroundSyncPass(deps?: {
  syncHealth?: () => Promise<{ records_ingested?: number }>;
  flushOutbox?: () => Promise<{ succeeded?: number }>;
  backgroundFetch?: BackgroundFetchDriver | null;
}): Promise<number> {
  const bf = deps?.backgroundFetch !== undefined ? deps.backgroundFetch : getBackgroundFetch();
  const NO_DATA = bf?.BackgroundFetchResult?.NoData ?? 1;
  const NEW_DATA = bf?.BackgroundFetchResult?.NewData ?? 2;
  const FAILED = bf?.BackgroundFetchResult?.Failed ?? 3;

  try {
    let syncedAnything = false;

    if (!deps?.syncHealth || !deps?.flushOutbox) {
      const { hydrateSessionFromStorage } = await import('@/src/api/client');
      await hydrateSessionFromStorage();
    }

    const syncHealth =
      deps?.syncHealth ??
      (async () => {
        const { syncHealthMetrics } = await import('@/src/services/healthSyncService');
        return await syncHealthMetrics(undefined, false);
      });

    const flushOutbox =
      deps?.flushOutbox ??
      (async () => {
        const { syncOfflineMutations } = await import('@/src/services/api');
        return await syncOfflineMutations();
      });

    try {
      const healthRes = await syncHealth();
      if ((healthRes?.records_ingested ?? 0) > 0) {
        syncedAnything = true;
      }
    } catch {
      // Health bridge may be unavailable (e.g., Expo Go or denied permissions); continue to outbox
    }

    try {
      const outboxRes = await flushOutbox();
      if ((outboxRes?.succeeded ?? 0) > 0) {
        syncedAnything = true;
      }
    } catch {
      // Outbox entries remain safely queued for the next OS background window
    }

    return syncedAnything ? NEW_DATA : NO_DATA;
  } catch {
    return FAILED;
  }
}

// Register task definition at module top-level as required by expo-task-manager
const topLevelTaskManager = getTaskManager();
if (topLevelTaskManager && typeof topLevelTaskManager.defineTask === 'function') {
  try {
    topLevelTaskManager.defineTask(LIFELENS_BACKGROUND_SYNC_TASK, () =>
      executeBackgroundSyncPass()
    );
  } catch {
    // Ignore duplicate registration during hot reload
  }
}

export async function getBackgroundSyncStatus(
  drivers?: {
    taskManager?: TaskManagerDriver | null;
    backgroundFetch?: BackgroundFetchDriver | null;
  }
): Promise<BackgroundSyncStatus> {
  const tm = drivers?.taskManager !== undefined ? drivers.taskManager : getTaskManager();
  const bf = drivers?.backgroundFetch !== undefined ? drivers.backgroundFetch : getBackgroundFetch();

  if (!tm || !bf) {
    return {
      available: false,
      registered: false,
      reason: 'Background fetch requires a native iOS or Android development/production build.',
    };
  }

  try {
    const status = await bf.getStatusAsync();
    const available = status === bf.BackgroundFetchStatus.Available;
    const registered = await tm.isTaskRegisteredAsync(LIFELENS_BACKGROUND_SYNC_TASK);
    return {
      available,
      registered,
      reason: available ? undefined : 'OS background app refresh is restricted or denied.',
    };
  } catch (e: unknown) {
    return {
      available: false,
      registered: false,
      reason: e instanceof Error ? e.message : 'Unable to query background fetch status.',
    };
  }
}

export async function registerBackgroundSyncTask(
  minimumIntervalSeconds = DEFAULT_BACKGROUND_SYNC_INTERVAL_SECONDS,
  drivers?: {
    taskManager?: TaskManagerDriver | null;
    backgroundFetch?: BackgroundFetchDriver | null;
  }
): Promise<boolean> {
  const tm = drivers?.taskManager !== undefined ? drivers.taskManager : getTaskManager();
  const bf = drivers?.backgroundFetch !== undefined ? drivers.backgroundFetch : getBackgroundFetch();
  if (!tm || !bf) return false;

  try {
    const status = await bf.getStatusAsync();
    if (status !== bf.BackgroundFetchStatus.Available) {
      return false;
    }

    const alreadyRegistered = await tm.isTaskRegisteredAsync(LIFELENS_BACKGROUND_SYNC_TASK);
    if (!alreadyRegistered) {
      await bf.registerTaskAsync(LIFELENS_BACKGROUND_SYNC_TASK, {
        minimumInterval: minimumIntervalSeconds,
        stopOnTerminate: false,
        startOnBoot: true,
      });
    }
    return true;
  } catch {
    return false;
  }
}

export async function unregisterBackgroundSyncTask(
  drivers?: {
    taskManager?: TaskManagerDriver | null;
    backgroundFetch?: BackgroundFetchDriver | null;
  }
): Promise<void> {
  const tm = drivers?.taskManager !== undefined ? drivers.taskManager : getTaskManager();
  const bf = drivers?.backgroundFetch !== undefined ? drivers.backgroundFetch : getBackgroundFetch();
  if (!tm || !bf) return;

  try {
    const registered = await tm.isTaskRegisteredAsync(LIFELENS_BACKGROUND_SYNC_TASK);
    if (registered) {
      await bf.unregisterTaskAsync(LIFELENS_BACKGROUND_SYNC_TASK);
    }
  } catch {
    // ignore
  }
}
