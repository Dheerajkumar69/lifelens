import type { VoiceChatResponse } from '@/src/types/api.types';

export const VOICE_API_KEY_REQUIRED_TOAST =
  'Voice transcription requires an API key — configure it in Settings';
export const VOICE_SYNTHESIS_UNAVAILABLE_TOAST = 'Voice synthesis unavailable';
export const VOICE_REQUEST_FAILED_TOAST =
  'Voice request failed. Check your connection and tap to retry.';

/**
 * Maps an error thrown by voiceApi.chat/transcribe into a clear, user-facing toast message.
 */
export function getVoiceErrorToast(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err ?? '');
  const lower = message.toLowerCase();

  if (
    lower.includes('requires an api key') ||
    lower.includes('configure it in settings') ||
    (lower.includes('(503)') && lower.includes('api key'))
  ) {
    return VOICE_API_KEY_REQUIRED_TOAST;
  }

  if (lower.includes('(503)') && lower.includes('speech-to-text')) {
    return 'Voice transcription is currently unavailable. Please try again later.';
  }

  return VOICE_REQUEST_FAILED_TOAST;
}

/**
 * Returns a user-facing toast notice when backend TTS synthesis is unavailable
 * instead of playing silence or a placeholder tone.
 */
export function getTtsUnavailableToast(
  response: Pick<VoiceChatResponse, 'audio_base64' | 'tts_available' | 'tts_error'>
): string | null {
  if (response.tts_available === false || !response.audio_base64) {
    return response.tts_error?.trim() || VOICE_SYNTHESIS_UNAVAILABLE_TOAST;
  }
  return null;
}
