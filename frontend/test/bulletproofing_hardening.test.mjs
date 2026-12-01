import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { queryCache } from '../src/utils/queryCache.ts';
import { validateDailyEntryForm } from '../src/utils/entryValidation.ts';
import { parseCsvStatementText } from '../src/services/statementParserService.ts';

describe('Bulletproofing Hardening Suite', () => {
  it('queryCache.invalidate(pattern) prevents stale in-flight fetches from repopulating cache', async () => {
    queryCache.invalidate();
    let resolveFetch;
    const stalePromise = queryCache.fetch(
      'dashboard:2026-12-01',
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
      { forceRefresh: true }
    );

    // Mutation happens while fetch is in flight
    queryCache.invalidate('dashboard');

    resolveFetch({ lifeScore: 42 });
    await stalePromise;

    assert.equal(queryCache.get('dashboard:2026-12-01'), undefined);
  });

  it('validateDailyEntryForm enforces upper bounds and rejects negative resting_heart_rate', () => {
    const { valid, errors } = validateDailyEntryForm({
      date: '2026-11-01',
      sleep_hours: 7.5,
      sleep_quality: 4,
      screen_time_hours: 3,
      steps: 5000,
      deep_work_hours: 3,
      daily_spend: 2000000,
      unlock_count: 5000,
      calories_burned: 50000,
      tasks_completed: 500,
      resting_heart_rate: -10,
    });

    assert.equal(valid, false);
    assert.ok(errors.daily_spend);
    assert.ok(errors.unlock_count);
    assert.ok(errors.calories_burned);
    assert.ok(errors.tasks_completed);
    assert.ok(errors.resting_heart_rate);
  });

  it('parseCsvStatementText rejects oversized CSV payloads and missing required columns safely', () => {
    assert.deepEqual(parseCsvStatementText('foo,bar\n1,2'), []);
    const huge = 'a'.repeat(5_000_001);
    assert.throws(() => parseCsvStatementText(huge), /maximum supported size/i);
  });
});
