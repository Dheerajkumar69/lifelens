/**
 * Android Health Connect Bridge & Google Fit Reader
 *
 * Reads Steps, SleepSession, ExerciseSession, TotalCaloriesBurned,
 * ActiveCaloriesBurned, HeartRate, and RestingHeartRate from Android Health Connect.
 * Because Google Fit syncs its data into Health Connect when "Sync Fit with Health Connect"
 * is enabled, this bridge supports reading all Health Connect sources or filtering
 * specifically to Google Fit (`com.google.android.apps.fitness`).
 *
 * Safe on Web, iOS, Expo Go, and Node test runners: native `react-native-health-connect`
 * is loaded lazily only on Android native builds.
 */

import { getPlatformOS } from '@/src/utils/platform';
import type { RawHealthMetrics, RawSleepSample } from '@/src/services/healthSyncService';

export const GOOGLE_FIT_PACKAGE = 'com.google.android.apps.fitness';

export type HealthConnectAvailability =
  | 'AVAILABLE'
  | 'UNAVAILABLE'
  | 'PROVIDER_UPDATE_REQUIRED'
  | 'NOT_SUPPORTED_PLATFORM'
  | 'MISSING_NATIVE_BRIDGE';

export interface HealthConnectStatusInfo {
  status: HealthConnectAvailability;
  initialized: boolean;
  grantedPermissionsCount: number;
  message: string;
}

export interface HealthConnectRawBundle {
  stepsRecords: Array<{
    startTime: string;
    endTime: string;
    count: number;
    metadata?: { dataOrigin?: string };
  }>;
  sleepRecords: Array<{
    startTime: string;
    endTime: string;
    stages?: Array<{ startTime: string; endTime: string; stage: number }>;
    metadata?: { dataOrigin?: string };
  }>;
  exerciseRecords: Array<{
    startTime: string;
    endTime: string;
    metadata?: { dataOrigin?: string };
  }>;
  caloriesRecords: Array<{
    startTime: string;
    endTime: string;
    energy?: { inKilocalories?: number; inCalories?: number };
    metadata?: { dataOrigin?: string };
  }>;
  restingHrRecords: Array<{
    time?: string;
    startTime?: string;
    beatsPerMinute?: number;
    samples?: Array<{ time: string; beatsPerMinute: number }>;
    metadata?: { dataOrigin?: string };
  }>;
}

const READ_PERMISSIONS = [
  { accessType: 'read', recordType: 'Steps' },
  { accessType: 'read', recordType: 'SleepSession' },
  { accessType: 'read', recordType: 'ExerciseSession' },
  { accessType: 'read', recordType: 'TotalCaloriesBurned' },
  { accessType: 'read', recordType: 'ActiveCaloriesBurned' },
  { accessType: 'read', recordType: 'RestingHeartRate' },
  { accessType: 'read', recordType: 'HeartRate' },
  { accessType: 'read', recordType: 'ReadHealthDataHistory' },
] as const;

/**
 * Maps Android Health Connect SleepStageType integer constants to LifeLens RawSleepSample stages.
 * Constants from Health Connect: 0=UNKNOWN, 1=AWAKE, 2=SLEEPING, 3=OUT_OF_BED, 4=LIGHT, 5=DEEP, 6=REM
 */
export function mapHealthConnectSleepStage(stage: number): RawSleepSample['stage'] {
  switch (stage) {
    case 1:
    case 3:
      return 'AWAKE';
    case 5:
      return 'DEEP';
    case 6:
      return 'REM';
    case 2:
    case 4:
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

function matchesOrigin(
  metadata: { dataOrigin?: string } | undefined,
  googleFitOnly: boolean
): boolean {
  if (!googleFitOnly) return true;
  return metadata?.dataOrigin === GOOGLE_FIT_PACKAGE;
}

/**
 * Pure aggregator: converts raw Health Connect record arrays into daily RawHealthMetrics.
 */
export function aggregateHealthConnectRecords(
  bundle: HealthConnectRawBundle,
  options: { googleFitOnly?: boolean } = {}
): RawHealthMetrics[] {
  const googleFitOnly = Boolean(options.googleFitOnly);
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

  for (const rec of bundle.stepsRecords) {
    if (!matchesOrigin(rec.metadata, googleFitOnly)) continue;
    const count = Number(rec.count);
    if (!Number.isFinite(count) || count <= 0) continue;
    const key = toLocalDateKey(rec.startTime);
    getBucket(key).steps += Math.round(count);
  }

  for (const rec of bundle.sleepRecords) {
    if (!matchesOrigin(rec.metadata, googleFitOnly)) continue;
    // Attribute a sleep session to the date the user woke up (endTime)
    const key = toLocalDateKey(rec.endTime || rec.startTime);
    const bucket = getBucket(key);
    if (rec.stages && rec.stages.length > 0) {
      for (const st of rec.stages) {
        bucket.sleepSamples.push({
          startDate: st.startTime,
          endDate: st.endTime,
          stage: mapHealthConnectSleepStage(st.stage),
        });
      }
    } else if (rec.startTime && rec.endTime) {
      bucket.sleepSamples.push({
        startDate: rec.startTime,
        endDate: rec.endTime,
        stage: 'CORE',
      });
    }
  }

  for (const rec of bundle.exerciseRecords) {
    if (!matchesOrigin(rec.metadata, googleFitOnly)) continue;
    const startMs = new Date(rec.startTime).getTime();
    const endMs = new Date(rec.endTime).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
    const mins = Math.round((endMs - startMs) / 60000);
    if (mins > 0) {
      getBucket(toLocalDateKey(rec.startTime)).activeMinutes += mins;
    }
  }

  for (const rec of bundle.caloriesRecords) {
    if (!matchesOrigin(rec.metadata, googleFitOnly)) continue;
    const kcal =
      rec.energy?.inKilocalories ?? (rec.energy?.inCalories ? rec.energy.inCalories / 1000 : 0);
    if (kcal > 0) {
      getBucket(toLocalDateKey(rec.startTime)).caloriesBurned += Math.round(kcal);
    }
  }

  for (const rec of bundle.restingHrRecords) {
    if (!matchesOrigin(rec.metadata, googleFitOnly)) continue;
    if (typeof rec.beatsPerMinute === 'number' && rec.time) {
      getBucket(toLocalDateKey(rec.time)).hrValues.push(rec.beatsPerMinute);
    } else if (rec.samples && rec.samples.length > 0) {
      for (const s of rec.samples) {
        if (typeof s.beatsPerMinute === 'number') {
          getBucket(toLocalDateKey(s.time)).hrValues.push(s.beatsPerMinute);
        }
      }
    }
  }

  const results: RawHealthMetrics[] = [];
  for (const [date, b] of Array.from(byDate.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    const avgHr =
      b.hrValues.length > 0
        ? Math.round((b.hrValues.reduce((acc, v) => acc + v, 0) / b.hrValues.length) * 10) / 10
        : undefined;
    results.push({
      date,
      steps: b.steps,
      sleepSamples: b.sleepSamples,
      activeMinutes: b.activeMinutes > 0 ? b.activeMinutes : undefined,
      caloriesBurned: b.caloriesBurned > 0 ? b.caloriesBurned : undefined,
      restingHeartRate: avgHr,
    });
  }

  return results;
}

async function loadHealthConnectModule() {
  if (getPlatformOS() !== 'android') {
    return null;
  }
  try {
    const mod = await import('react-native-health-connect');
    // Verify native bridge is actually linked (Expo Go will have missing native methods)
    if (typeof mod?.getSdkStatus !== 'function') {
      return null;
    }
    return mod;
  } catch {
    return null;
  }
}

export async function getHealthConnectStatus(): Promise<HealthConnectStatusInfo> {
  if (getPlatformOS() !== 'android') {
    return {
      status: 'NOT_SUPPORTED_PLATFORM',
      initialized: false,
      grantedPermissionsCount: 0,
      message: 'Android Health Connect is only available on Android devices.',
    };
  }

  const hc = await loadHealthConnectModule();
  if (!hc) {
    return {
      status: 'MISSING_NATIVE_BRIDGE',
      initialized: false,
      grantedPermissionsCount: 0,
      message:
        'Health Connect native bridge is not linked in this runtime (Expo Go). Build with `npx expo run:android` to connect.',
    };
  }

  try {
    const sdkStatus = await hc.getSdkStatus();
    if (sdkStatus === hc.SdkAvailabilityStatus.SDK_UNAVAILABLE) {
      return {
        status: 'UNAVAILABLE',
        initialized: false,
        grantedPermissionsCount: 0,
        message: 'Health Connect is not installed on this Android device.',
      };
    }
    if (sdkStatus === hc.SdkAvailabilityStatus.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) {
      return {
        status: 'PROVIDER_UPDATE_REQUIRED',
        initialized: false,
        grantedPermissionsCount: 0,
        message: 'Health Connect needs an update from the Google Play Store.',
      };
    }

    const initialized = await hc.initialize();
    const granted = initialized ? await hc.getGrantedPermissions() : [];
    return {
      status: 'AVAILABLE',
      initialized,
      grantedPermissionsCount: granted.length,
      message:
        granted.length > 0
          ? `Health Connect ready (${granted.length} permissions granted).`
          : 'Health Connect available. Tap Grant Permissions to connect.',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      status: 'MISSING_NATIVE_BRIDGE',
      initialized: false,
      grantedPermissionsCount: 0,
      message: `Health Connect bridge unavailable: ${msg}`,
    };
  }
}

export async function requestHealthConnectPermissions(): Promise<{
  granted: boolean;
  count: number;
  message: string;
}> {
  const hc = await loadHealthConnectModule();
  if (!hc) {
    throw new Error(
      'Health Connect requires a native Android build (`npx expo run:android`). It cannot run in Expo Go or Web.'
    );
  }

  const ok = await hc.initialize();
  if (!ok) {
    throw new Error('Could not initialize Android Health Connect SDK.');
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const granted = await hc.requestPermission(READ_PERMISSIONS as any);
  return {
    granted: granted.length > 0,
    count: granted.length,
    message:
      granted.length > 0
        ? `Granted ${granted.length} Health Connect permissions.`
        : 'No Health Connect permissions were granted.',
  };
}

export async function openHealthConnectAppSettings(): Promise<boolean> {
  const hc = await loadHealthConnectModule();
  if (!hc) return false;
  try {
    hc.openHealthConnectSettings();
    return true;
  } catch {
    return false;
  }
}

async function readAllRecords<T extends 'Steps' | 'SleepSession' | 'ExerciseSession' | 'ActiveCaloriesBurned' | 'TotalCaloriesBurned' | 'RestingHeartRate'>(
  hc: NonNullable<Awaited<ReturnType<typeof loadHealthConnectModule>>>,
  recordType: T,
  baseOpts: {
    timeRangeFilter: { operator: 'between'; startTime: string; endTime: string };
    dataOriginFilter?: string[];
  }
) {
  const allRecords: unknown[] = [];
  let pageToken: string | undefined;
  let safetyPages = 0;

  do {
    const res = await hc
      .readRecords(recordType, {
        ...baseOpts,
        pageSize: 1000,
        ...(pageToken ? { pageToken } : {}),
      })
      .catch(() => ({ records: [], pageToken: undefined }));

    if (Array.isArray(res?.records) && res.records.length > 0) {
      allRecords.push(...res.records);
    }
    pageToken = res?.pageToken;
    safetyPages += 1;
  } while (pageToken && safetyPages < 200);

  return allRecords;
}

export async function readHealthConnectDays(
  days: number | 'all' = 7,
  googleFitOnly = false
): Promise<RawHealthMetrics[]> {
  const hc = await loadHealthConnectModule();
  if (!hc) {
    throw new Error(
      'Health Connect requires a native Android build (`npx expo run:android`). It cannot run in Expo Go or Web.'
    );
  }

  const initialized = await hc.initialize();
  if (!initialized) {
    throw new Error('Failed to initialize Android Health Connect SDK.');
  }

  const end = new Date();
  const start =
    days === 'all'
      ? new Date('2010-01-01T00:00:00.000Z')
      : new Date(end.getTime() - Math.max(1, Math.round(days)) * 86400000);
  const timeRangeFilter = {
    operator: 'between' as const,
    startTime: start.toISOString(),
    endTime: end.toISOString(),
  };

  const dataOriginFilter = googleFitOnly ? [GOOGLE_FIT_PACKAGE] : undefined;
  const queryOpts = dataOriginFilter ? { timeRangeFilter, dataOriginFilter } : { timeRangeFilter };

  const [stepsRecords, sleepRecords, exerciseRecords, activeCalRecords, totalCalRecords, restingHrRecords] =
    await Promise.all([
      readAllRecords(hc, 'Steps', queryOpts),
      readAllRecords(hc, 'SleepSession', queryOpts),
      readAllRecords(hc, 'ExerciseSession', queryOpts),
      readAllRecords(hc, 'ActiveCaloriesBurned', queryOpts),
      readAllRecords(hc, 'TotalCaloriesBurned', queryOpts),
      readAllRecords(hc, 'RestingHeartRate', queryOpts),
    ]);

  // Prefer ActiveCaloriesBurned if present; fall back to TotalCaloriesBurned
  const caloriesRecords = activeCalRecords.length > 0 ? activeCalRecords : totalCalRecords;

  return aggregateHealthConnectRecords(
    {
      stepsRecords: stepsRecords as HealthConnectRawBundle['stepsRecords'],
      sleepRecords: sleepRecords as HealthConnectRawBundle['sleepRecords'],
      exerciseRecords: exerciseRecords as HealthConnectRawBundle['exerciseRecords'],
      caloriesRecords: caloriesRecords as HealthConnectRawBundle['caloriesRecords'],
      restingHrRecords: restingHrRecords as HealthConnectRawBundle['restingHrRecords'],
    },
    { googleFitOnly }
  );
}
