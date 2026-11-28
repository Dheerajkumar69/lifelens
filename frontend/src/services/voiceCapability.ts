/**
 * Voice Recording Capability & Web MediaRecorder MIME Negotiation (§7.3)
 *
 * Pure helper module with lazy runtime imports so it can be imported safely
 * in React Native, Web, and Node test runners without loading Flow-typed `react-native`.
 */

import { getPlatformOS } from '@/src/utils/platform';

export interface VoiceRecordingCapability {
  supported: boolean;
  isExpoGo: boolean;
  platform: string;
  reason: string | null;
}

function detectExpoGo(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Constants = require('expo-constants')?.default ?? require('expo-constants');
    return Constants?.executionEnvironment === 'storeClient';
  } catch {
    return false;
  }
}

export function getPreferredWebAudioMimeType(): { mimeType: string; extension: string } {
  if (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function') {
    if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
      return { mimeType: 'audio/webm;codecs=opus', extension: 'webm' };
    }
    if (MediaRecorder.isTypeSupported('audio/webm')) {
      return { mimeType: 'audio/webm', extension: 'webm' };
    }
    if (MediaRecorder.isTypeSupported('audio/mp4')) {
      return { mimeType: 'audio/mp4', extension: 'mp4' };
    }
  }
  return { mimeType: 'audio/webm', extension: 'webm' };
}

export function evaluateVoiceRecordingCapability(overrides?: {
  platform?: string;
  isExpoGo?: boolean;
  hasWebMediaRecorder?: boolean;
  hasNativeAudio?: boolean;
}): VoiceRecordingCapability {
  const platform = overrides?.platform ?? getPlatformOS();
  const isExpoGo = overrides?.isExpoGo ?? detectExpoGo();

  if (platform === 'web') {
    const hasWeb =
      overrides?.hasWebMediaRecorder ??
      (typeof navigator !== 'undefined' &&
        Boolean(navigator.mediaDevices?.getUserMedia) &&
        typeof MediaRecorder !== 'undefined');
    return {
      supported: hasWeb,
      isExpoGo: false,
      platform,
      reason: hasWeb
        ? null
        : 'Audio recording (MediaRecorder) is not supported in this browser.',
    };
  }

  let hasNative = overrides?.hasNativeAudio;
  if (hasNative === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      hasNative = Boolean(require('expo-av')?.Audio);
    } catch {
      hasNative = false;
    }
  }

  if (isExpoGo || !hasNative) {
    return {
      supported: false,
      isExpoGo,
      platform,
      reason:
        'Voice recording uses expo-av and requires a custom EAS development build (eas build --profile development). Expo Go does not include this native audio module — use Text Chat in Expo Go or Web.',
    };
  }

  return {
    supported: true,
    isExpoGo: false,
    platform,
    reason: null,
  };
}
