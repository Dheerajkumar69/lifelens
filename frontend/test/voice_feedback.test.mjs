import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  getTtsUnavailableToast,
  getVoiceErrorToast,
  VOICE_API_KEY_REQUIRED_TOAST,
  VOICE_REQUEST_FAILED_TOAST,
  VOICE_SYNTHESIS_UNAVAILABLE_TOAST,
} from '../src/components/assistant/voiceFeedback.ts';

describe('Voice Mode User Feedback Helpers (§3.6)', () => {
  test('returns Settings toast when STT fails due to missing API key (503)', () => {
    const err = new Error(
      'POST /api/assistant/voice/chat failed (503): Voice transcription requires an API key — configure it in Settings'
    );
    assert.equal(getVoiceErrorToast(err), VOICE_API_KEY_REQUIRED_TOAST);
  });

  test('returns generic error toast for non-key network failures', () => {
    const err = new Error('Network request failed');
    assert.equal(getVoiceErrorToast(err), VOICE_REQUEST_FAILED_TOAST);
  });

  test('returns "Voice synthesis unavailable" when tts_available is false or audio_base64 is null', () => {
    assert.equal(
      getTtsUnavailableToast({
        audio_base64: null,
        tts_available: false,
        tts_error: 'Voice synthesis unavailable',
      }),
      VOICE_SYNTHESIS_UNAVAILABLE_TOAST
    );

    assert.equal(
      getTtsUnavailableToast({
        audio_base64: null,
        tts_available: undefined,
        tts_error: null,
      }),
      VOICE_SYNTHESIS_UNAVAILABLE_TOAST
    );
  });

  test('returns null when real TTS audio is available', () => {
    assert.equal(
      getTtsUnavailableToast({
        audio_base64: 'UklGRg==',
        tts_available: true,
        tts_error: null,
      }),
      null
    );
  });
});
