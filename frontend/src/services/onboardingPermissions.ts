/**
 * Onboarding Permissions Rationale & Request Helpers (Section 8)
 *
 * Explains WHY each permission (Health, Microphone, SMS) is needed before
 * triggering OS runtime prompts, and handles denials / Web / Expo Go cleanly.
 */

import { getPlatformOS } from '@/src/utils/platform';
import {
  SMS_PERMISSION_RATIONALE,
  requestSmsRuntimePermission,
} from '@/src/services/smsPermissionService';
import { evaluateVoiceRecordingCapability } from '@/src/services/voiceCapability';
import { startAutoTracking } from '@/src/services/autoTrackingService';

export type OnboardingPermissionId = 'health' | 'microphone' | 'sms';
export type PermissionOutcomeStatus = 'pending' | 'granted' | 'denied' | 'blocked' | 'unavailable' | 'skipped';

export interface OnboardingPermissionSpec {
  id: OnboardingPermissionId;
  title: string;
  subtitle: string;
  why: string;
  privacyNote: string;
  icon: 'heart' | 'mic' | 'chatbubble-ellipses';
  color: string;
  bg: string;
}

export const PERMISSION_ITEMS: OnboardingPermissionSpec[] = [
  {
    id: 'health',
    title: 'Health & Activity Sync',
    subtitle: 'Apple HealthKit / Android Health Connect',
    why: 'Automatically imports your daily steps, sleep stages, resting heart rate, and workouts so your Life Score updates without manual typing.',
    privacyNote: 'Read-only access. Data is encrypted and never sold or shared with advertisers.',
    icon: 'heart',
    color: '#16A34A',
    bg: '#DCFCE7',
  },
  {
    id: 'microphone',
    title: 'Microphone (Voice AI)',
    subtitle: 'Hands-free check-ins & AI conversations',
    why: 'Lets you speak naturally to log your day or ask LifeLens AI about your sleep, focus, and spending patterns.',
    privacyNote: 'Audio is only captured while you hold the mic button — never in the background.',
    icon: 'mic',
    color: '#2563EB',
    bg: '#DBEAFE',
  },
  {
    id: 'sms',
    title: 'On-Device SMS Parser',
    subtitle: 'Android bank & UPI debit alerts',
    why: SMS_PERMISSION_RATIONALE.summary,
    privacyNote:
      '100% on-device parsing: raw SMS messages never leave your phone. OTPs and personal chats are ignored.',
    icon: 'chatbubble-ellipses',
    color: '#C05621',
    bg: '#FFEAE0',
  },
];

export interface PermissionRequestResult {
  status: PermissionOutcomeStatus;
  message: string;
}

export async function requestHealthPermission(): Promise<PermissionRequestResult> {
  const platform = getPlatformOS();
  if (platform === 'web') {
    return {
      status: 'unavailable',
      message: 'OS Health sync is available on iOS (HealthKit) and Android (Health Connect) mobile builds. You can log or import CSV on Web.',
    };
  }
  try {
    if (platform === 'ios') {
      const { requestHealthKitPermissions } = await import('@/src/services/healthKitBridge');
      const hk = await requestHealthKitPermissions();
      if (!hk.granted) {
        return {
          status: 'denied',
          message: hk.message || 'Apple HealthKit permission was not granted. You can enable it later in Settings.',
        };
      }
    } else if (platform === 'android') {
      const { requestHealthConnectPermissions } = await import('@/src/services/healthConnectBridge');
      const hc = await requestHealthConnectPermissions();
      if (!hc.granted) {
        return {
          status: 'denied',
          message: hc.message || 'Health Connect permission was not granted. You can enable it later in Settings.',
        };
      }
    }

    const status = await startAutoTracking();
    if (status.enabled) {
      return {
        status: 'granted',
        message: 'Health & activity sync enabled.',
      };
    }
    return {
      status: 'denied',
      message: 'Health permission was not granted. You can enable it later in Settings.',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Health sync unavailable on this build.';
    return { status: 'unavailable', message: msg };
  }
}

export async function requestMicrophonePermission(): Promise<PermissionRequestResult> {
  const cap = evaluateVoiceRecordingCapability();
  if (!cap.supported) {
    return {
      status: 'unavailable',
      message: cap.reason || 'Microphone recording is not available in this runtime.',
    };
  }

  if (cap.platform === 'web') {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      return { status: 'granted', message: 'Microphone access granted.' };
    } catch {
      return {
        status: 'denied',
        message: 'Microphone permission was declined. You can still use Text Chat anytime.',
      };
    }
  }

  try {
    const { requestRecordingPermissionsAsync } = require('expo-audio');
    const res = await requestRecordingPermissionsAsync();
    if (res?.granted) {
      return { status: 'granted', message: 'Microphone access granted.' };
    }
    return {
      status: res?.canAskAgain === false ? 'blocked' : 'denied',
      message: 'Microphone permission was declined. Voice mode can be enabled later in device settings.',
    };
  } catch {
    return {
      status: 'unavailable',
      message: 'Native audio module unavailable in Expo Go. Use a development build or Web.',
    };
  }
}

export async function requestSmsPermission(): Promise<PermissionRequestResult> {
  const res = await requestSmsRuntimePermission();
  return {
    status: res.status,
    message: res.message,
  };
}
