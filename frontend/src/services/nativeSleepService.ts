/**
 * LifeLens Native Sleep & Circadian Health Service
 *
 * Standalone, on-device sleep tracking engine that does NOT require Google Fit or Apple HealthKit.
 *
 * Capabilities:
 * - Sleep session tracking (Bedtime, Wake-up, Duration, Subjective/Sensor Quality 1-5).
 * - On-device physiological ultradian cycle synthesizer (Core, Deep, REM, Awake, In-Bed).
 * - Resting heart rate tracking (bpm).
 * - Circadian drift calculation (bedtime variance & phase advance/delay).
 * - Social jetlag calculation (weekday vs weekend sleep midpoint divergence).
 * - Dispatches granular intervals to `/api/telemetry/sleep-intervals/batch` and rolls up to DailyEntry.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { telemetryApi, entriesApi } from '@/src/services/api';
import type { SleepIntervalCreate, SleepSummaryResponse } from '@/src/types/api.types';

export interface SleepSessionInput {
  date: string;               // YYYY-MM-DD
  bedtime: string;            // "HH:MM" e.g. "23:15"
  wakeTime: string;           // "HH:MM" e.g. "07:15"
  sleepQuality: number;       // 1 - 5
  restingHeartRate?: number;  // 35 - 150 bpm
  inBedLeadMinutes?: number;  // Minutes in bed before falling asleep (default 15)
  customIntervals?: SleepIntervalCreate[];
}

export interface CircadianMetrics {
  driftMinutes: number;       // Variance from reference bedtime (e.g. +30 = 30m phase delay)
  phaseShift: 'advance' | 'delay' | 'aligned';
  midpointTime: string;       // "HH:MM"
  midpointMinutesFromMidnight: number;
  socialJetlagMinutes?: number;
}

const STORAGE_KEY_PREFIX = '@lifelens_sleep_session_';

/**
 * Parses a clock string. Returns minutes from midnight, or null when invalid.
 */
export function parseClockTime(timeStr: string): number | null {
  if (!timeStr || typeof timeStr !== 'string') return null;
  const match = timeStr.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/**
 * Converts "HH:MM" to minutes from midnight (0 - 1439).
 */
export function timeToMinutes(timeStr: string): number {
  return parseClockTime(timeStr) ?? 0;
}

/**
 * Converts minutes from midnight to "HH:MM".
 */
export function minutesToTime(totalMins: number): string {
  const normalized = ((totalMins % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = Math.floor(normalized % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Computes the duration in hours between bedtime and wake time.
 * Handles crossing midnight (e.g. 23:00 to 07:00 = 8h).
 */
export function calculateSleepDurationHours(bedtime: string, wakeTime: string): number {
  const bedMins = parseClockTime(bedtime);
  let wakeMins = parseClockTime(wakeTime);
  if (bedMins === null || wakeMins === null || wakeMins === bedMins) return 0;
  if (wakeMins < bedMins) {
    wakeMins += 1440; // Crossed midnight
  }
  return Math.round(((wakeMins - bedMins) / 60) * 100) / 100;
}

/**
 * Calculates sleep midpoint and circadian drift against a reference bedtime (default 23:00).
 */
export function calculateCircadianDrift(
  bedtime: string,
  wakeTime: string,
  referenceBedtime = '23:00'
): CircadianMetrics {
  const bedMins = timeToMinutes(bedtime);
  let wakeMins = timeToMinutes(wakeTime);
  if (wakeMins < bedMins) {
    wakeMins += 1440;
  }

  // Midpoint
  const midpointMins = Math.round((bedMins + wakeMins) / 2) % 1440;
  const midpointTime = minutesToTime(midpointMins);

  // Drift from reference
  const refMins = timeToMinutes(referenceBedtime);
  let driftMins = bedMins - refMins;
  if (driftMins > 720) driftMins -= 1440;
  if (driftMins < -720) driftMins += 1440;

  let phaseShift: 'advance' | 'delay' | 'aligned' = 'aligned';
  if (driftMins > 15) {
    phaseShift = 'delay';
  } else if (driftMins < -15) {
    phaseShift = 'advance';
  }

  return {
    driftMinutes: driftMins,
    phaseShift,
    midpointTime,
    midpointMinutesFromMidnight: midpointMins,
  };
}

/**
 * Synthesizes physiological sleep stage intervals based on ultradian 90-minute sleep cycles.
 * Standard healthy adult distribution:
 * - Deep sleep: 15-22% (front-loaded in first two cycles)
 * - REM sleep: 20-25% (back-loaded in later cycles)
 * - Core / Light sleep: 50-55%
 * - Brief awakenings: 3-5%
 */
export function synthesizeUltradianSleepStages(
  dateStr: string,
  bedtime: string,
  wakeTime: string,
  inBedLeadMinutes = 15
): SleepIntervalCreate[] {
  const intervals: SleepIntervalCreate[] = [];

  const [by, bm, bd] = dateStr.split('-').map((v) => parseInt(v, 10));
  const [wHour, wMin] = wakeTime.split(':').map((v) => parseInt(v, 10));

  // Determine actual dates: if bedtime is >= 12:00, it's on dateStr (or previous night), wake is morning of dateStr
  // Standard convention: Entry date is waking morning.
  // Bedtime on previous evening:
  const wakeDate = new Date(Date.UTC(by, bm - 1, bd, wHour, wMin, 0));
  const sleepStartDate = new Date(wakeDate.getTime());
  const durHours = calculateSleepDurationHours(bedtime, wakeTime);
  sleepStartDate.setMinutes(sleepStartDate.getMinutes() - Math.round(durHours * 60));

  // 1. In-Bed interval prior to falling asleep
  if (inBedLeadMinutes > 0) {
    const inBedStart = new Date(sleepStartDate.getTime() - inBedLeadMinutes * 60000);
    intervals.push({
      start_time: inBedStart.toISOString(),
      end_time: sleepStartDate.toISOString(),
      stage: 'in_bed',
      duration_minutes: inBedLeadMinutes,
    });
  }

  const totalSleepMins = Math.round(durHours * 60);
  if (totalSleepMins <= 0) return intervals;

  const cycleCount = Math.max(1, Math.round(totalSleepMins / 90));
  let cursor = new Date(sleepStartDate.getTime());
  let remainingMins = totalSleepMins;

  for (let c = 0; c < cycleCount; c++) {
    const isFirstHalf = c < Math.ceil(cycleCount / 2);
    const cyclesLeft = cycleCount - c;
    // Never allocate more minutes than remain; short windows still add up.
    const cycleMins = Math.min(remainingMins, Math.round(remainingMins / cyclesLeft));
    remainingMins -= cycleMins;

    // Deep is higher in first half (e.g. 25-30m), lower later (0-10m)
    const deepMins = Math.min(cycleMins, Math.round(cycleMins * (isFirstHalf ? 0.32 : 0.08)));
    // REM is lower in first half (10-15m), higher later (25-35m)
    const remMins = Math.min(cycleMins - deepMins, Math.round(cycleMins * (isFirstHalf ? 0.12 : 0.35)));
    // Awake micro-arousal between cycles, bounded by what is left
    const awakeMins = c < cycleCount - 1 ? Math.min(3, cycleMins - deepMins - remMins) : 0;
    // Core/Light gets the remainder so each cycle sums exactly to cycleMins
    const coreMins = cycleMins - deepMins - remMins - awakeMins;

    const push = (stage: string, mins: number) => {
      if (mins <= 0) return;
      const end = new Date(cursor.getTime() + mins * 60000);
      intervals.push({
        start_time: cursor.toISOString(),
        end_time: end.toISOString(),
        stage,
        duration_minutes: mins,
      });
      cursor = end;
    };

    push('deep', deepMins);
    push('core', coreMins);
    push('rem', remMins);
    push('awake', awakeMins);
  }

  return intervals;
}

/**
 * Primary Native Sleep Recorder:
 * Records a complete sleep session locally, computes intervals, dispatches to backend telemetry & daily entry.
 */
export async function recordNativeSleepSession(input: SleepSessionInput): Promise<{
  sleepHours: number;
  sleepQuality: number;
  intervals: SleepIntervalCreate[];
  circadian: CircadianMetrics;
  summary?: SleepSummaryResponse;
}> {
  if (parseClockTime(input.bedtime) === null || parseClockTime(input.wakeTime) === null) {
    throw new Error('Bedtime and wake time must be valid 24-hour HH:MM values.');
  }
  const durationHours = calculateSleepDurationHours(input.bedtime, input.wakeTime);
  if (durationHours <= 0) {
    throw new Error('Bedtime and wake time must be different.');
  }
  if (durationHours > 16) {
    throw new Error('A sleep session cannot exceed 16 hours. Check the bedtime and wake time.');
  }
  if (input.sleepQuality < 1 || input.sleepQuality > 5) {
    throw new Error('Sleep quality must be between 1 and 5.');
  }
  if (
    input.restingHeartRate != null &&
    (input.restingHeartRate < 30 || input.restingHeartRate > 220)
  ) {
    throw new Error('Resting heart rate must be between 30 and 220 bpm.');
  }

  const circadian = calculateCircadianDrift(input.bedtime, input.wakeTime);

  const intervals = input.customIntervals && input.customIntervals.length > 0
    ? input.customIntervals
    : synthesizeUltradianSleepStages(
        input.date,
        input.bedtime,
        input.wakeTime,
        input.inBedLeadMinutes ?? 15
      );

  // Backend counts only asleep stages; match it so the entry and summary agree.
  const asleepMins = intervals
    .filter((i) => {
      const stage = (i.stage ?? '').toLowerCase();
      return stage !== 'awake' && stage !== 'in_bed';
    })
    .reduce((sum, i) => sum + (i.duration_minutes ?? 0), 0);
  const asleepHours = Math.round((asleepMins / 60) * 100) / 100;

  // 1. Cache locally on device
  try {
    await AsyncStorage.setItem(
      `${STORAGE_KEY_PREFIX}${input.date}`,
      JSON.stringify({
        ...input,
        durationHours,
        asleepHours,
        circadian,
        timestamp: new Date().toISOString(),
      })
    );
  } catch (err) {
    console.warn('[nativeSleepService] Local cache failed:', err);
  }

  // 2. Dispatch intervals batch to backend
  try {
    await telemetryApi.sleepIntervals.createBatch({
      intervals,
      resting_heart_rate: input.restingHeartRate ?? null,
      auto_merge_daily_entry: true,
    });
  } catch (err) {
    console.warn('[nativeSleepService] Backend sleep intervals batch dispatch failed:', err);
  }

  // 3. Update or create DailyEntry with sleep fields
  try {
    await entriesApi.update(input.date, {
      sleep_hours: asleepHours,
      sleep_quality: input.sleepQuality,
      sleep_bedtime: input.bedtime,
      resting_heart_rate: input.restingHeartRate ?? null,
    });
  } catch {
    // If not exists yet, create minimal entry
    try {
      await entriesApi.create({
        date: input.date,
        sleep_hours: asleepHours,
        sleep_quality: input.sleepQuality,
        sleep_bedtime: input.bedtime,
        resting_heart_rate: input.restingHeartRate ?? null,
        screen_time_hours: 0,
        steps: 0,
        deep_work_hours: 0,
        daily_spend: 0,
      });
    } catch (createErr) {
      console.warn('[nativeSleepService] Daily entry update/create failed:', createErr);
    }
  }

  // 4. Fetch updated summary from backend
  let summary: SleepSummaryResponse | undefined;
  try {
    summary = await telemetryApi.sleepIntervals.getSummary(input.date);
  } catch {
    // offline or backend mock fallback
  }

  return {
    sleepHours: asleepHours,
    sleepQuality: input.sleepQuality,
    intervals,
    circadian,
    summary,
  };
}

export const nativeSleepService = {
  parseClockTime,
  timeToMinutes,
  minutesToTime,
  calculateSleepDurationHours,
  calculateCircadianDrift,
  synthesizeUltradianSleepStages,
  recordNativeSleepSession,
};
