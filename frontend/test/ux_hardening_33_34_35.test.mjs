import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DAILY_ENTRY_BOUNDS,
  validateDailyEntryForm,
} from '../src/utils/entryValidation.ts';
import {
  extractTemplateCategories,
  filterExperimentTemplates,
  formatMetricLabel,
} from '../src/utils/experimentTemplates.ts';

describe('Section 3.3: Daily Entry Form Validation', () => {
  const validBase = {
    date: '2026-11-27',
    todayStr: '2026-11-28',
    sleep_hours: 7.5,
    sleep_quality: 4,
    sleep_bedtime: '23:00',
    resting_heart_rate: 62,
    screen_time_hours: 5,
    social_media_hours: 1.5,
    unlock_count: 40,
    steps: 8500,
    active_minutes: 45,
    calories_burned: 400,
    deep_work_hours: 4,
    tasks_completed: 6,
    daily_spend: 35,
    mood_score: 7,
    energy_level: 4,
    notes: 'Solid productive day.',
  };

  test('accepts a valid daily entry within all bounds', () => {
    const res = validateDailyEntryForm(validBase);
    assert.equal(res.valid, true);
    assert.deepEqual(res.errors, {});
  });

  test('caps sleep_hours strictly between 0 and 24', () => {
    assert.equal(DAILY_ENTRY_BOUNDS.sleep_hours.max, 24);
    const tooHigh = validateDailyEntryForm({ ...validBase, sleep_hours: 25 });
    assert.equal(tooHigh.valid, false);
    assert.ok(tooHigh.errors.sleep_hours);

    const negative = validateDailyEntryForm({ ...validBase, sleep_hours: -1 });
    assert.equal(negative.valid, false);
    assert.ok(negative.errors.sleep_hours);
  });

  test('caps mood_score strictly between 1 and 10', () => {
    assert.equal(DAILY_ENTRY_BOUNDS.mood_score.min, 1);
    assert.equal(DAILY_ENTRY_BOUNDS.mood_score.max, 10);
    assert.equal(validateDailyEntryForm({ ...validBase, mood_score: 0 }).valid, false);
    assert.equal(validateDailyEntryForm({ ...validBase, mood_score: 11 }).valid, false);
    assert.equal(validateDailyEntryForm({ ...validBase, mood_score: 10 }).valid, true);
  });

  test('caps steps strictly between 0 and 100,000', () => {
    assert.equal(DAILY_ENTRY_BOUNDS.steps.max, 100000);
    const over = validateDailyEntryForm({ ...validBase, steps: 100001 });
    assert.equal(over.valid, false);
    assert.ok(over.errors.steps);

    const boundary = validateDailyEntryForm({ ...validBase, steps: 100000 });
    assert.equal(boundary.valid, true);
  });

  test('rejects social_media_hours > screen_time_hours, future dates, and invalid bedtime', () => {
    const res = validateDailyEntryForm({
      ...validBase,
      date: '2026-11-29',
      social_media_hours: 6,
      screen_time_hours: 4,
      sleep_bedtime: '25:99',
    });
    assert.equal(res.valid, false);
    assert.ok(res.errors.date);
    assert.ok(res.errors.social_media_hours);
    assert.ok(res.errors.sleep_bedtime);
  });
});

describe('Section 3.4: Experiment Hub Template Search & Filtering', () => {
  const templates = [
    {
      id: 'tpl_digital_sunset',
      title: 'Digital Sunset: 1h Screen-Free Before Bed',
      category: 'Sleep & Recovery',
      target_metric: 'sleep_hours',
      desired_direction: 'INCREASE',
      duration_days: 7,
      difficulty: 'Moderate',
      estimated_time_commitment: '60 min screen-free / night',
      intervention_rule: 'No screens within 60 minutes of bedtime',
      hypothesis: 'Improve sleep duration',
      scientific_rationale: 'Melatonin protection',
      icon_name: 'moon-outline',
    },
    {
      id: 'tpl_evening_walk',
      title: 'Post-Dinner 20-Min Decompression Walk',
      category: 'Health & Activity',
      target_metric: 'steps',
      desired_direction: 'INCREASE',
      duration_days: 7,
      difficulty: 'Easy',
      estimated_time_commitment: '20 min / evening',
      intervention_rule: 'Take a 20-minute walk after dinner',
      hypothesis: 'Boost step count',
      scientific_rationale: 'Glycemic control',
      icon_name: 'walk-outline',
    },
  ];

  test('extracts unique categories with All prepended', () => {
    assert.deepEqual(extractTemplateCategories(templates), [
      'All',
      'Sleep & Recovery',
      'Health & Activity',
    ]);
  });

  test('filters by search query across title, metric, difficulty, and category', () => {
    assert.equal(filterExperimentTemplates(templates, 'sunset', 'All').length, 1);
    assert.equal(filterExperimentTemplates(templates, 'easy', 'All').length, 1);
    assert.equal(filterExperimentTemplates(templates, '', 'Health & Activity').length, 1);
    assert.equal(filterExperimentTemplates(templates, 'nonexistent', 'All').length, 0);
  });

  test('formats metric labels into human-readable descriptions', () => {
    assert.equal(formatMetricLabel('sleep_hours'), 'Sleep Duration (hrs)');
    assert.equal(formatMetricLabel('steps'), 'Daily Steps');
  });
});
