import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  GOOGLE_FIT_PACKAGE,
  mapHealthConnectSleepStage,
  aggregateHealthConnectRecords,
  getHealthConnectStatus,
  readHealthConnectDays,
} from '../src/services/healthConnectBridge.ts';

describe('Health Connect Bridge & Google Fit Aggregator', () => {
  it('maps Health Connect sleep stage constants accurately', () => {
    assert.equal(mapHealthConnectSleepStage(1), 'AWAKE');
    assert.equal(mapHealthConnectSleepStage(3), 'AWAKE');
    assert.equal(mapHealthConnectSleepStage(5), 'DEEP');
    assert.equal(mapHealthConnectSleepStage(6), 'REM');
    assert.equal(mapHealthConnectSleepStage(2), 'CORE');
    assert.equal(mapHealthConnectSleepStage(4), 'CORE');
    assert.equal(mapHealthConnectSleepStage(0), 'CORE');
  });

  it('aggregates multi-day steps, sleep stages, exercise, calories, and resting HR', () => {
    const result = aggregateHealthConnectRecords({
      stepsRecords: [
        {
          startTime: '2026-11-10T09:00:00',
          endTime: '2026-11-10T10:00:00',
          count: 4200,
          metadata: { dataOrigin: GOOGLE_FIT_PACKAGE },
        },
        {
          startTime: '2026-11-10T17:00:00',
          endTime: '2026-11-10T18:00:00',
          count: 3800,
          metadata: { dataOrigin: 'com.samsung.health' },
        },
        {
          startTime: '2026-11-11T08:00:00',
          endTime: '2026-11-11T08:30:00',
          count: -50, // invalid negative ignored
        },
      ],
      sleepRecords: [
        {
          startTime: '2026-11-09T23:00:00',
          endTime: '2026-11-10T07:00:00',
          stages: [
            { startTime: '2026-11-09T23:00:00', endTime: '2026-11-10T01:00:00', stage: 4 },
            { startTime: '2026-11-10T01:00:00', endTime: '2026-11-10T03:00:00', stage: 5 },
          ],
          metadata: { dataOrigin: GOOGLE_FIT_PACKAGE },
        },
      ],
      exerciseRecords: [
        {
          startTime: '2026-11-10T07:30:00',
          endTime: '2026-11-10T08:15:00',
          metadata: { dataOrigin: GOOGLE_FIT_PACKAGE },
        },
        {
          // Invalid reversed timestamps should be skipped safely
          startTime: '2026-11-10T12:00:00',
          endTime: '2026-11-10T11:00:00',
        },
      ],
      caloriesRecords: [
        {
          startTime: '2026-11-10T07:30:00',
          energy: { inKilocalories: 320 },
        },
        {
          startTime: '2026-11-10T18:00:00',
          energy: { inCalories: 150000 }, // 150 kcal
        },
      ],
      restingHrRecords: [
        {
          time: '2026-11-10T07:05:00',
          beatsPerMinute: 60,
        },
        {
          samples: [
            { time: '2026-11-10T07:10:00', beatsPerMinute: 64 },
          ],
        },
      ],
    });

    assert.equal(result.length, 1);
    const day = result[0];
    assert.equal(day.date, '2026-11-10');
    assert.equal(day.steps, 8000);
    assert.equal(day.sleepSamples.length, 2);
    assert.equal(day.sleepSamples[0].stage, 'CORE');
    assert.equal(day.sleepSamples[1].stage, 'DEEP');
    assert.equal(day.activeMinutes, 45);
    assert.equal(day.caloriesBurned, 470);
    assert.equal(day.restingHeartRate, 62);
  });

  it('filters strictly to Google Fit origin when googleFitOnly is true', () => {
    const result = aggregateHealthConnectRecords(
      {
        stepsRecords: [
          {
            startTime: '2026-11-10T09:00:00',
            endTime: '2026-11-10T10:00:00',
            count: 3000,
            metadata: { dataOrigin: GOOGLE_FIT_PACKAGE },
          },
          {
            startTime: '2026-11-10T10:00:00',
            endTime: '2026-11-10T11:00:00',
            count: 5000,
            metadata: { dataOrigin: 'com.other.tracker' },
          },
        ],
        sleepRecords: [],
        exerciseRecords: [],
        caloriesRecords: [],
        restingHrRecords: [],
      },
      { googleFitOnly: true }
    );

    assert.equal(result.length, 1);
    assert.equal(result[0].steps, 3000);
  });

  it('returns empty array for empty Health Connect bundle', () => {
    const result = aggregateHealthConnectRecords({
      stepsRecords: [],
      sleepRecords: [],
      exerciseRecords: [],
      caloriesRecords: [],
      restingHrRecords: [],
    });
    assert.deepEqual(result, []);
  });

  it('reports NOT_SUPPORTED_PLATFORM and throws descriptive error on non-Android runtimes', async () => {
    const status = await getHealthConnectStatus();
    assert.equal(status.status, 'NOT_SUPPORTED_PLATFORM');
    assert.equal(status.initialized, false);

    await assert.rejects(
      () => readHealthConnectDays(7, false),
      /requires a native Android build/i
    );
  });
});
