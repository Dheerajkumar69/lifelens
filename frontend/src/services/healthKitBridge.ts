/**
 * iOS Apple HealthKit Bridge (via `react-native-health`)
 *
 * Reads StepCount, SleepAnalysis, AppleExerciseTime, ActiveEnergyBurned,
 * and RestingHeartRate from Apple HealthKit on iOS development/production builds.
 *
 * Safe on Web, Android, Expo Go, and Node test runners: native `react-native-health`
 * is loaded lazily only on iOS native builds.
 */

import { getPlatformOS } from '@/src/utils/platform';
import type { RawHealthMetrics, RawSleepSample } from '@/src/services/healthSyncService';

export type HealthKitAvailability =
  | 'AVAILABLE'
  | 'UNAVAILABLE'
  | 'NOT_SUPPORTED_PLATFORM'
  | 'MISSING_NATIVE_BRIDGE';

export interface HealthKitStatusInfo {
  status: HealthKitAvailability;
  initialized: boolean;
  message: string;
}

export interface HealthKitStepSample {
  startDate: string;
  endDate: string;
  value: number;
}

export interface HealthKitSleepSample {
  startDate: string;
  endDate: string;
  value: string; // 'INBED' | 'ASLEEP' | 'CORE' | 'DEEP' | 'REM' | 'AWAKE'
}

export interface HealthKitNumericSample {
  startDate: string;
  endDate: string;
  value: number;
}

export interface HealthKitRawBundle {
  stepSamples: HealthKitStepSample[];
  sleepSamples: HealthKitSleepSample[];
  activeEnergySamples: HealthKitNumericSample[];
  exerciseTimeSamples: HealthKitNumericSample[];
  restingHrSamples: HealthKitNumericSample[];
}

export interface AppleHealthKitDriver {
  Constants?: {
    Permissions?: Record<string, string>;
  };
  isAvailable?: (callback: (err: unknown, available: boolean) => void) => void;
  initHealthKit: (
    permissions: { permissions: { read: string[]; write?: string[] } },
    callback: (err: unknown) => void
  ) => void;
  getDailyStepCountSamples?: (
    options: { startDate: string; endDate?: string },
    callback: (err: unknown, results: HealthKitStepSample[]) => void
  ) => void;
  getSleepSamples?: (
    options: { startDate: string; endDate?: string; ascending?: boolean },
    callback: (err: unknown, results: HealthKitSleepSample[]) => void
  ) => void;
  getActiveEnergyBurned?: (
    options: { startDate: string; endDate?: string },
    callback: (err: unknown, results: HealthKitNumericSample[]) => void
  ) => void;
  getAppleExerciseTime?: (
    options: { startDate: string; endDate?: string },
    callback: (err: unknown, results: HealthKitNumericSample[]) => void
  ) => void;
  getRestingHeartRateSamples?: (
    options: { startDate: string; endDate?: string; unit?: string; ascending?: boolean },
    callback: (err: unknown, results: HealthKitNumericSample[]) => void
  ) => void;
}

const DEFAULT_READ_PERMISSIONS = [
  'StepCount',
  'SleepAnalysis',
  'ActiveEnergyBurned',
  'AppleExerciseTime',
  'RestingHeartRate',
  'HeartRate',
];

function getNativeHealthKit(): AppleHealthKitDriver | null {
  if (getPlatformOS() !== 'ios') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-health');
    const kit = mod?.default ?? mod;
    if (kit && typeof kit.initHealthKit === 'function') {
      return kit as AppleHealthKitDriver;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Maps Apple HealthKit sleep sample `value` strings to LifeLens RawSleepSample stages.
 */
export function mapHealthKitSleepValue(value: string): RawSleepSample['stage'] {
  const upper = String(value || '').toUpperCase();
  switch (upper) {
    case 'AWAKE':
      return 'AWAKE';
    case 'INBED':
    case 'IN_BED':
      return 'IN_BED';
    case 'DEEP':
      return 'DEEP';
    case 'REM':
      return 'REM';
    case 'CORE':
    case 'ASLEEP':
    default:
      return 'CORE';
  }
}

function toLocalDateKey(isoTimestamp: string): string {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) {
    return isoTimestamp.slice(0, 10);
  }
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Pure aggregator: converts raw Apple HealthKit sample arrays into daily RawHealthMetrics.
 */
export function aggregateHealthKitRecords(bundle: HealthKitRawBundle): RawHealthMetrics[] {
  const byDate = new Map<
    string,
    {
      steps: number;
      sleepSamples: RawSleepSample[];
      activeMinutes: number;
      caloriesBurned: number;
      hrValues: number[];
    }
  >();

  const getBucket = (dateKey: string) => {
    let bucket = byDate.get(dateKey);
    if (!bucket) {
      bucket = {
        steps: 0,
        sleepSamples: [],
        activeMinutes: 0,
        caloriesBurned: 0,
        hrValues: [],
      };
      byDate.set(dateKey, bucket);
    }
    return bucket;
  };

  for (const rec of bundle.stepSamples) {
    const key = toLocalDateKey(rec.startDate);
    getBucket(key).steps += Math.max(0, Math.round(Number(rec.value) || 0));
  }

  for (const rec of bundle.sleepSamples) {
    const key = toLocalDateKey(rec.endDate || rec.startDate);
    getBucket(key).sleepSamples.push({
      startDate: rec.startDate,
      endDate: rec.endDate,
      stage: mapHealthKitSleepValue(rec.value),
    });
  }

  for (const rec of bundle.activeEnergySamples) {
    const key = toLocalDateKey(rec.startDate);
    getBucket(key).caloriesBurned += Math.max(0, Number(rec.value) || 0);
  }

  for (const rec of bundle.exerciseTimeSamples) {
    const key = toLocalDateKey(rec.startDate);
    getBucket(key).activeMinutes += Math.max(0, Number(rec.value) || 0);
  }

  for (const rec of bundle.restingHrSamples) {
    const key = toLocalDateKey(rec.startDate);
    const bpm = Number(rec.value);
    if (bpm > 0 && bpm < 250) {
      getBucket(key).hrValues.push(bpm);
    }
  }

  return Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, bucket]) => {
      const avgHr =
        bucket.hrValues.length > 0
          ? Math.round(
              (bucket.hrValues.reduce((sum, v) => sum + v, 0) / bucket.hrValues.length) * 10
            ) / 10
          : undefined;
      return {
        date,
        sleepSamples: bucket.sleepSamples,
        steps: bucket.steps,
        activeMinutes: bucket.activeMinutes > 0 ? Math.round(bucket.activeMinutes) : undefined,
        caloriesBurned: bucket.caloriesBurned > 0 ? Math.round(bucket.caloriesBurned) : undefined,
        restingHeartRate: avgHr,
      };
    });
}

function promisifyCallback<T>(
  fn: ((cb: (err: unknown, result: T) => void) => void) | undefined,
  fallback: T
): Promise<T> {
  if (!fn) return Promise.resolve(fallback);
  return new Promise<T>((resolve, reject) => {
    fn((err, result) => {
      if (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      resolve(result ?? fallback);
    });
  });
}

export async function getHealthKitStatus(
  driverOverride?: AppleHealthKitDriver | null
): Promise<HealthKitStatusInfo> {
  if (driverOverride === undefined && getPlatformOS() !== 'ios') {
    return {
      status: 'NOT_SUPPORTED_PLATFORM',
      initialized: false,
      message: 'Apple HealthKit is only available on iOS devices.',
    };
  }

  const kit = driverOverride !== undefined ? driverOverride : getNativeHealthKit();
  if (!kit) {
    return {
      status: 'MISSING_NATIVE_BRIDGE',
      initialized: false,
      message:
        'Apple HealthKit native module is not linked in this build. Use an EAS iOS development or production build.',
    };
  }

  if (typeof kit.isAvailable === 'function') {
    try {
      const available = await promisifyCallback<boolean>((cb) => kit.isAvailable!(cb), false);
      if (!available) {
        return {
          status: 'UNAVAILABLE',
          initialized: false,
          message: 'Apple HealthKit is not available on this iOS device.',
        };
      }
    } catch (e: unknown) {
      return {
        status: 'UNAVAILABLE',
        initialized: false,
        message: e instanceof Error ? e.message : 'HealthKit availability check failed.',
      };
    }
  }

  return {
    status: 'AVAILABLE',
    initialized: true,
    message: 'Apple HealthKit bridge is ready.',
  };
}

export async function requestHealthKitPermissions(
  driverOverride?: AppleHealthKitDriver | null
): Promise<{ granted: boolean; message: string }> {
  const statusInfo = await getHealthKitStatus(driverOverride);
  if (statusInfo.status !== 'AVAILABLE') {
    return { granted: false, message: statusInfo.message };
  }

  const kit = driverOverride !== undefined ? driverOverride! : getNativeHealthKit()!;
  const readPerms = kit.Constants?.Permissions
    ? DEFAULT_READ_PERMISSIONS.map((p) => kit.Constants!.Permissions![p] || p)
    : DEFAULT_READ_PERMISSIONS;

  await new Promise<void>((resolve, reject) => {
    kit.initHealthKit({ permissions: { read: readPerms, write: [] } }, (err) => {
      if (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      resolve();
    });
  });

  return {
    granted: true,
    message: 'Apple HealthKit permissions initialized.',
  };
}

export async function readHealthKitDays(
  days = 7,
  driverOverride?: AppleHealthKitDriver | null
): Promise<RawHealthMetrics[]> {
  const perm = await requestHealthKitPermissions(driverOverride);
  if (!perm.granted) {
    throw new Error(perm.message);
  }

  const kit = driverOverride !== undefined ? driverOverride! : getNativeHealthKit()!;
  const end = new Date();
  const start = new Date(end.getTime() - Math.max(1, days) * 86400000);
  const options = {
    startDate: start.toISOString(),
    endDate: end.toISOString(),
  };

  const [stepSamples, sleepSamples, activeEnergySamples, exerciseTimeSamples, restingHrSamples] =
    await Promise.all([
      promisifyCallback<HealthKitStepSample[]>(
        kit.getDailyStepCountSamples
          ? (cb) => kit.getDailyStepCountSamples!(options, cb)
          : undefined,
        []
      ),
      promisifyCallback<HealthKitSleepSample[]>(
        kit.getSleepSamples
          ? (cb) => kit.getSleepSamples!({ ...options, ascending: true }, cb)
          : undefined,
        []
      ),
      promisifyCallback<HealthKitNumericSample[]>(
        kit.getActiveEnergyBurned ? (cb) => kit.getActiveEnergyBurned!(options, cb) : undefined,
        []
      ),
      promisifyCallback<HealthKitNumericSample[]>(
        kit.getAppleExerciseTime ? (cb) => kit.getAppleExerciseTime!(options, cb) : undefined,
        []
      ),
      promisifyCallback<HealthKitNumericSample[]>(
        kit.getRestingHeartRateSamples
          ? (cb) => kit.getRestingHeartRateSamples!({ ...options, unit: 'bpm', ascending: true }, cb)
          : undefined,
        []
      ),
    ]);

  return aggregateHealthKitRecords({
    stepSamples,
    sleepSamples,
    activeEnergySamples,
    exerciseTimeSamples,
    restingHrSamples,
  });
}
