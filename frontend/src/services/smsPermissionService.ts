/**
 * Android Runtime SMS Permission Service (Phase 5 / Section 7.2)
 *
 * Handles Android 6+ runtime `READ_SMS` permission checks and grants using
 * React Native's `PermissionsAndroid` API (safe on iOS, Web, and Node test runners).
 *
 * Privacy-first design:
 * - Always present a clear rationale explaining that 100% of SMS parsing happens
 *   on-device and zero raw SMS text ever leaves the phone.
 * - Handle denial and `never_ask_again` gracefully by disabling the SMS connector
 *   and offering CSV Statement import as a zero-permission alternative.
 */

import { getPlatformOS } from '@/src/utils/platform';

export type SmsPermissionStatus = 'granted' | 'denied' | 'blocked' | 'unavailable';

export interface SmsPermissionResult {
  status: SmsPermissionStatus;
  granted: boolean;
  message: string;
}

export interface PermissionsAndroidDriver {
  PERMISSIONS: {
    READ_SMS: string;
  };
  RESULTS: {
    GRANTED: string;
    DENIED: string;
    NEVER_ASK_AGAIN: string;
  };
  check: (permission: string) => Promise<boolean>;
  request: (
    permission: string,
    rationale?: {
      title: string;
      message: string;
      buttonPositive: string;
      buttonNegative?: string;
      buttonNeutral?: string;
    }
  ) => Promise<string>;
}

export const SMS_PERMISSION_RATIONALE = {
  title: 'On-Device SMS Financial Parser',
  summary:
    'LifeLens can automatically detect UPI & bank debit alerts on your Android device so you never have to log expenses manually.',
  privacyBullets: [
    '100% On-Device Parsing: Raw SMS messages never leave your phone or touch our servers.',
    'Transactional Only: OTPs, personal chats, and promotional messages are immediately discarded.',
    'Sanitized Telemetry: Only the merchant name, amount, currency, and category are synced.',
    'Google Play Policy Notice: READ_SMS is a restricted Android permission. You can deny it anytime and use CSV Bank Statements instead.',
  ],
} as const;

function getPermissionsAndroidDriver(): PermissionsAndroidDriver | null {
  if (getPlatformOS() !== 'android') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native');
    const pa = rn?.PermissionsAndroid;
    if (pa && typeof pa.check === 'function' && typeof pa.request === 'function') {
      return pa as PermissionsAndroidDriver;
    }
    return null;
  } catch {
    return null;
  }
}

export function getSmsDenialExplanation(status: SmsPermissionStatus): string {
  switch (status) {
    case 'blocked':
      return 'SMS permission is blocked in Android system settings. The SMS Financial Parser has been disabled. Enable "SMS" in App Settings or use CSV Statement import instead.';
    case 'denied':
      return 'SMS permission was declined, so the On-Device SMS Financial Parser remains disabled. You can grant access anytime or import a CSV bank statement.';
    case 'unavailable':
      return 'Automatic SMS reading is only available on native Android builds (not Web or iOS). Use CSV Bank Statement import on this platform.';
    case 'granted':
    default:
      return 'On-device SMS financial parsing permission is granted.';
  }
}

export async function checkSmsPermissionStatus(
  driverOverride?: PermissionsAndroidDriver | null
): Promise<SmsPermissionStatus> {
  if (driverOverride === undefined && getPlatformOS() !== 'android') {
    return 'unavailable';
  }
  const pa = driverOverride !== undefined ? driverOverride : getPermissionsAndroidDriver();
  if (!pa) return 'unavailable';

  try {
    const granted = await pa.check(pa.PERMISSIONS.READ_SMS);
    return granted ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

export async function requestSmsRuntimePermission(
  driverOverride?: PermissionsAndroidDriver | null
): Promise<SmsPermissionResult> {
  if (driverOverride === undefined && getPlatformOS() !== 'android') {
    const msg = getSmsDenialExplanation('unavailable');
    return { status: 'unavailable', granted: false, message: msg };
  }

  const pa = driverOverride !== undefined ? driverOverride : getPermissionsAndroidDriver();
  if (!pa) {
    const msg = getSmsDenialExplanation('unavailable');
    return { status: 'unavailable', granted: false, message: msg };
  }

  const alreadyGranted = await checkSmsPermissionStatus(pa);
  if (alreadyGranted === 'granted') {
    return {
      status: 'granted',
      granted: true,
      message: getSmsDenialExplanation('granted'),
    };
  }

  const result = await pa.request(pa.PERMISSIONS.READ_SMS, {
    title: SMS_PERMISSION_RATIONALE.title,
    message:
      'LifeLens parses bank and UPI debit alerts locally on your device. Raw SMS messages never leave your phone.',
    buttonPositive: 'Allow On-Device Parsing',
    buttonNegative: 'Not Now',
  });

  if (result === pa.RESULTS.GRANTED) {
    return {
      status: 'granted',
      granted: true,
      message: getSmsDenialExplanation('granted'),
    };
  }

  if (result === pa.RESULTS.NEVER_ASK_AGAIN) {
    return {
      status: 'blocked',
      granted: false,
      message: getSmsDenialExplanation('blocked'),
    };
  }

  return {
    status: 'denied',
    granted: false,
    message: getSmsDenialExplanation('denied'),
  };
}
