import test from 'node:test';
import assert from 'node:assert/strict';

import {
  COMMON_TIMEZONES,
  detectDeviceTimezone,
  filterTimezones,
  getTimezoneListWithDetected,
} from '../src/utils/timezone.ts';
import {
  PERMISSION_ITEMS,
  requestHealthPermission,
  requestSmsPermission,
} from '../src/services/onboardingPermissions.ts';

test('Section 8: Timezone detection and filtering', () => {
  const detected = detectDeviceTimezone();
  assert.equal(typeof detected, 'string');
  assert.ok(detected.length > 0);

  const withCustom = getTimezoneListWithDetected('America/Phoenix');
  assert.equal(withCustom[0].id, 'America/Phoenix');
  assert.ok(COMMON_TIMEZONES.some((t) => t.id === 'Asia/Kolkata'));

  const kolkata = filterTimezones('kolkata');
  assert.equal(kolkata.length, 1);
  assert.equal(kolkata[0].id, 'Asia/Kolkata');

  const utcMatches = filterTimezones('UTC+05:30');
  assert.ok(utcMatches.some((t) => t.id === 'Asia/Kolkata'));
});

test('Section 8: Permissions onboarding rationale covers Health, Microphone, SMS', () => {
  const ids = PERMISSION_ITEMS.map((p) => p.id);
  assert.deepEqual(ids, ['health', 'microphone', 'sms']);

  for (const item of PERMISSION_ITEMS) {
    assert.ok(item.title.length > 0);
    assert.ok(item.why.length > 20, `${item.id} must explain why before requesting`);
    assert.ok(item.privacyNote.length > 15, `${item.id} must include privacy note`);
  }
});

test('Section 8: Permission request helpers fail gracefully outside native mobile', async () => {
  const healthRes = await requestHealthPermission();
  assert.ok(['unavailable', 'denied'].includes(healthRes.status));
  assert.ok(healthRes.message.length > 0);

  const smsRes = await requestSmsPermission();
  assert.equal(smsRes.status, 'unavailable');
  assert.ok(smsRes.message.includes('Android'));
});
