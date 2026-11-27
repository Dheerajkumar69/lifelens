import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  SUPPORTED_CURRENCIES,
  getCurrencySymbol,
  formatCurrency,
} from '../src/utils/currency.ts';
import { emptyDashboardData } from '../src/api/dashboardAggregator.ts';

test('Currency helper: maps supported currencies and formats amounts', () => {
  assert.equal(getCurrencySymbol('INR'), '₹');
  assert.equal(getCurrencySymbol('usd'), '$');
  assert.equal(getCurrencySymbol('EUR'), '€');
  assert.equal(getCurrencySymbol('GBP'), '£');
  assert.equal(getCurrencySymbol(null), '₹');
  assert.equal(getCurrencySymbol('CHF'), 'CHF ');

  assert.equal(formatCurrency(35000, 'INR'), '₹35,000');
  assert.equal(formatCurrency(2400.4, 'USD'), '$2,400');
  assert.equal(formatCurrency(Number.NaN, 'USD'), '$0');
  assert.ok(SUPPORTED_CURRENCIES.length >= 6);
});

test('emptyDashboardData exposes daysTracked === 0', () => {
  assert.equal(emptyDashboardData.daysTracked, 0);
});

test('Onboarding screen, WeeklyDateSelector empty state, and Home empty state are wired', () => {
  const onboardingSrc = fs.readFileSync(
    path.resolve('app/onboarding.tsx'),
    'utf8'
  );
  assert.match(onboardingSrc, /TOTAL_STEPS = 5/);
  assert.match(onboardingSrc, /Set your monthly budget/);
  assert.match(onboardingSrc, /authApi\.updateSettings/);
  assert.match(onboardingSrc, /has_completed_onboarding: true/);

  const weeklySrc = fs.readFileSync(
    path.resolve('src/components/dashboard/WeeklyDateSelector.tsx'),
    'utf8'
  );
  assert.match(weeklySrc, /daysTracked\?: number/);
  assert.match(weeklySrc, /No days logged yet/);

  const homeSrc = fs.readFileSync(
    path.resolve('app/(tabs)/home.tsx'),
    'utf8'
  );
  assert.match(homeSrc, /isFirstUseEmpty/);
  assert.match(homeSrc, /Start by Logging Your First Day/);
  assert.match(homeSrc, /Log today's entry/);
  assert.match(homeSrc, /currency=\{userCurrency\}/);

  const settingsSrc = fs.readFileSync(
    path.resolve('app/(tabs)/settings.tsx'),
    'utf8'
  );
  assert.match(settingsSrc, /Monthly Budget & Currency/);
  assert.match(settingsSrc, /authApi\.updateSettings/);
});
