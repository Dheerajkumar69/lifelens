/**
 * LifeLens Cross-Platform Voice Service (Phase 4).
 *
 * Supports:
 * - High-quality audio recording with live metering volume levels (expo-av on native, MediaRecorder/WebAudio on web)
 * - Natural text-to-speech reading with pause/stop/replay controls (expo-speech on native, SpeechSynthesis on web)
 * - Remote audio playback for backend synthesized speech
 * - Permission management and edge-case guards (rapid taps, short recordings, empty audio)
 */

import { Platform } from 'react-native';
import * as Speech from 'expo-speech';
import {
  evaluateVoiceRecordingCapability,
  getPreferredWebAudioMimeType,
  type VoiceRecordingCapability,
} from '@/src/services/voiceCapability';

export { getPreferredWebAudioMimeType, type VoiceRecordingCapability };

// Lazy-resolve expo-audio ONLY on native so Web uses MediaRecorder/Audio
// and Expo Go builds without native audio never throw at startup.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _cachedExpoAudio: any = undefined;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getExpoAudio(): any {
  if (Platform.OS === 'web') return null;
  if (_cachedExpoAudio !== undefined) return _cachedExpoAudio;
  try {
    _cachedExpoAudio = require('expo-audio') ?? null;
  } catch {
    _cachedExpoAudio = null;
  }
  return _cachedExpoAudio;
}

export type VoiceState = 'IDLE' | 'RECORDING' | 'PROCESSING' | 'SPEAKING' | 'ERROR';

export interface RecordedAudioResult {
  uri: string;
  blob?: Blob;
  durationMs: number;
  filename: string;
  mimeType: string;
}

export interface VoiceServiceListeners {
  onStateChange?: (state: VoiceState) => void;
  onVolumeChange?: (normalizedVolume: number) => void; // 0.0 to 1.0
  onError?: (errorMessage: string) => void;
}

class VoiceService {
  private currentState: VoiceState = 'IDLE';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private recording: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private playbackSound: any = null;
  private recordStartTime = 0;
  private listeners: VoiceServiceListeners = {};
  private volumeInterval: ReturnType<typeof setInterval> | null = null;

  // Web-specific properties
  private webMediaRecorder: MediaRecorder | null = null;
  private webAudioChunks: Blob[] = [];
  private webAudioContext: AudioContext | null = null;
  private webAnalyser: AnalyserNode | null = null;
  private webMediaStream: MediaStream | null = null;
  private webPlaybackAudio: HTMLAudioElement | null = null;
  private webSelectedMime: { mimeType: string; extension: string } = {
    mimeType: 'audio/webm',
    extension: 'webm',
  };

  public getRecordingCapability(
    overrides?: {
      platform?: string;
      isExpoGo?: boolean;
      hasWebMediaRecorder?: boolean;
      hasNativeAudio?: boolean;
    }
  ): VoiceRecordingCapability {
    return evaluateVoiceRecordingCapability({
      ...overrides,
      hasNativeAudio: overrides?.hasNativeAudio ?? Boolean(getExpoAudio()),
    });
  }

  public setListeners(listeners: VoiceServiceListeners) {
    this.listeners = listeners;
  }

  public getState(): VoiceState {
    return this.currentState;
  }

  private setState(state: VoiceState) {
    this.currentState = state;
    this.listeners.onStateChange?.(state);
  }

  private lastWebObjectUrl: string | null = null;

  private revokeLastWebObjectUrl() {
    if (this.lastWebObjectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(this.lastWebObjectUrl);
      } catch {
        // ignore revoke error
      }
      this.lastWebObjectUrl = null;
    }
  }

  // ==========================================================================
  // Permissions
  // ==========================================================================

  public async requestPermissions(): Promise<boolean> {
    try {
      if (Platform.OS === 'web') {
        if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          stream.getTracks().forEach((track) => track.stop());
          return true;
        }
        return true;
      }

      const expoAudio = getExpoAudio();
      if (!expoAudio?.requestRecordingPermissionsAsync) {
        return false;
      }
      const { status, granted } = await expoAudio.requestRecordingPermissionsAsync();
      return Boolean(granted || status === 'granted');
    } catch {
      return false;
    }
  }

  // ==========================================================================
  // Audio Recording (STT Input)
  // ==========================================================================

  public async startRecording(): Promise<boolean> {
    if (this.currentState === 'RECORDING') {
      return false;
    }

    // Stop any ongoing playback
    await this.stopPlayback();
    await this.stopSpeaking();

    const hasPermission = await this.requestPermissions();
    if (!hasPermission) {
      this.listeners.onError?.(
        'Microphone permission was denied. Please enable microphone access in settings.'
      );
      this.setState('ERROR');
      return false;
    }

    try {
      this.recordStartTime = Date.now();

      if (Platform.OS === 'web') {
        return await this.startWebRecording();
      } else {
        return await this.startNativeRecording();
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to start recording';
      this.listeners.onError?.(msg);
      this.setState('ERROR');
      return false;
    }
  }

  private async startNativeRecording(): Promise<boolean> {
    const expoAudio = getExpoAudio();
    if (!expoAudio?.AudioModule?.AudioRecorder) {
      this.listeners.onError?.(
        'Voice recording on mobile requires an EAS development build (expo-audio). Please use Text Chat in Expo Go.'
      );
      this.setState('ERROR');
      return false;
    }

    await expoAudio.setAudioModeAsync({
      allowsRecording: true,
      playsInSilentMode: true,
      shouldPlayInBackground: false,
    });

    const recorder = new expoAudio.AudioModule.AudioRecorder({
      ...expoAudio.RecordingPresets.HIGH_QUALITY,
      isMeteringEnabled: true,
    });
    await recorder.prepareToRecordAsync();

    recorder.addListener(
      'recordingStatusUpdate',
      (status: { isRecording?: boolean; metering?: number }) => {
        if (status.isRecording && status.metering !== undefined) {
          // Metering is in dB from -160 to 0
          const db = status.metering;
          const normalized = Math.max(0, Math.min(1, (db + 60) / 60));
          this.listeners.onVolumeChange?.(normalized);
        }
      }
    );

    recorder.record();
    this.recording = recorder;
    this.setState('RECORDING');
    return true;
  }

  private async startWebRecording(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.listeners.onError?.('Audio recording is not supported in this browser.');
      this.setState('ERROR');
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.webMediaStream = stream;
      this.webAudioChunks = [];

      // Set up Web Audio Analyser for volume metering
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.webAudioContext = new AudioCtx();
        const source = this.webAudioContext.createMediaStreamSource(stream);
        this.webAnalyser = this.webAudioContext.createAnalyser();
        this.webAnalyser.fftSize = 256;
        source.connect(this.webAnalyser);

        const dataArray = new Uint8Array(this.webAnalyser.frequencyBinCount);
        this.volumeInterval = setInterval(() => {
          if (this.webAnalyser && this.currentState === 'RECORDING') {
            this.webAnalyser.getByteFrequencyData(dataArray);
            let sum = 0;
            for (let i = 0; i < dataArray.length; i++) {
              sum += dataArray[i];
            }
            const avg = sum / dataArray.length;
            const normalized = Math.min(1, avg / 128);
            this.listeners.onVolumeChange?.(normalized);
          }
        }, 100);
      }

      this.webSelectedMime = getPreferredWebAudioMimeType();
      const recorderOptions =
        typeof MediaRecorder.isTypeSupported === 'function' &&
        MediaRecorder.isTypeSupported(this.webSelectedMime.mimeType)
          ? { mimeType: this.webSelectedMime.mimeType }
          : undefined;
      const recorder = recorderOptions
        ? new MediaRecorder(stream, recorderOptions)
        : new MediaRecorder(stream);
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
          this.webAudioChunks.push(e.data);
        }
      };

      recorder.start(100);
      this.webMediaRecorder = recorder;
      this.setState('RECORDING');
      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Microphone access failed';
      this.listeners.onError?.(`Could not start audio recording: ${msg}`);
      this.setState('ERROR');
      return false;
    }
  }

  public async stopRecording(): Promise<RecordedAudioResult | null> {
    if (this.currentState !== 'RECORDING') {
      return null;
    }

    if (this.volumeInterval) {
      clearInterval(this.volumeInterval);
      this.volumeInterval = null;
    }

    const durationMs = Date.now() - this.recordStartTime;
    if (durationMs < 400) {
      this.listeners.onError?.('Recording was too short. Please press, speak, and tap stop.');
      await this.cancelRecording();
      return null;
    }

    try {
      this.setState('PROCESSING');

      if (Platform.OS === 'web') {
        return await this.stopWebRecording(durationMs);
      } else {
        return await this.stopNativeRecording(durationMs);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to finalize audio recording';
      this.listeners.onError?.(msg);
      this.revokeLastWebObjectUrl();
    this.setState('IDLE');
      return null;
    }
  }

  private async stopNativeRecording(durationMs: number): Promise<RecordedAudioResult | null> {
    if (!this.recording) {
      this.revokeLastWebObjectUrl();
    this.setState('IDLE');
      return null;
    }

    await this.recording.stop();
    const uri = this.recording.uri;
    this.recording = null;

    // Reset audio mode
    const expoAudio = getExpoAudio();
    if (expoAudio?.setAudioModeAsync) {
      try {
        await expoAudio.setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
        });
      } catch {
        // ignore
      }
    }

    if (!uri) {
      this.revokeLastWebObjectUrl();
    this.setState('IDLE');
      return null;
    }

    return {
      uri,
      durationMs,
      filename: `voice_${Date.now()}.m4a`,
      mimeType: 'audio/m4a',
    };
  }

  private async stopWebRecording(durationMs: number): Promise<RecordedAudioResult | null> {
    if (this.webMediaRecorder && this.webMediaRecorder.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        if (!this.webMediaRecorder || this.webMediaRecorder.state === 'inactive') {
          return resolve();
        }
        this.webMediaRecorder.addEventListener('stop', () => resolve(), { once: true });
        this.webMediaRecorder.stop();
        setTimeout(resolve, 300);
      });
    }

    if (this.webMediaStream) {
      this.webMediaStream.getTracks().forEach((track) => track.stop());
      this.webMediaStream = null;
    }

    if (this.webAudioContext) {
      await this.webAudioContext.close().catch(() => {});
      this.webAudioContext = null;
    }

    if (this.webAudioChunks.length === 0) {
      this.listeners.onError?.(
        'No audio was captured. Check microphone permissions and try again.'
      );
      this.revokeLastWebObjectUrl();
    this.setState('IDLE');
      return null;
    }

    this.revokeLastWebObjectUrl();
    const { mimeType, extension } = this.webSelectedMime;
    const blob = new Blob(this.webAudioChunks, { type: mimeType });
    const uri = typeof URL !== 'undefined' ? URL.createObjectURL(blob) : 'blob:voice-record';
    if (uri.startsWith('blob:')) {
      this.lastWebObjectUrl = uri;
    }

    return {
      uri,
      blob,
      durationMs,
      filename: `voice_${Date.now()}.${extension}`,
      mimeType,
    };
  }

  public async cancelRecording(): Promise<void> {
    if (this.volumeInterval) {
      clearInterval(this.volumeInterval);
      this.volumeInterval = null;
    }

    if (this.recording) {
      try {
        await this.recording.stop();
      } catch {
        // ignore cleanup error
      }
      this.recording = null;
    }

    if (this.webMediaRecorder && this.webMediaRecorder.state !== 'inactive') {
      try {
        this.webMediaRecorder.ondataavailable = null;
        this.webMediaRecorder.onstop = null;
        this.webMediaRecorder.stop();
      } catch {
        // ignore recorder stop error
      }
      this.webMediaRecorder = null;
    }

    if (this.webAudioContext) {
      try {
        await this.webAudioContext.close();
      } catch {
        // ignore audio context close error
      }
      this.webAudioContext = null;
      this.webAnalyser = null;
    }

    if (this.webMediaStream) {
      this.webMediaStream.getTracks().forEach((track) => track.stop());
      this.webMediaStream = null;
    }

    this.revokeLastWebObjectUrl();
    this.setState('IDLE');
    this.listeners.onVolumeChange?.(0);
  }

  // ==========================================================================
  // Text-To-Speech (TTS Output)
  // ==========================================================================

  public async speakText(text: string, rate = 1.0): Promise<void> {
    await this.stopSpeaking();
    await this.stopPlayback();

    const clean = text
      .replace(/[*#`_~]/g, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .trim();

    if (!clean) return;

    this.setState('SPEAKING');

    if (Platform.OS === 'web' && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.rate = rate;
      utterance.onend = () => {
        this.revokeLastWebObjectUrl();
    this.setState('IDLE');
        this.listeners.onVolumeChange?.(0);
      };
      utterance.onerror = () => {
        this.revokeLastWebObjectUrl();
    this.setState('IDLE');
        this.listeners.onVolumeChange?.(0);
      };
      window.speechSynthesis.speak(utterance);
    } else {
      Speech.speak(clean, {
        rate,
        language: 'en-US',
        onDone: () => {
          this.revokeLastWebObjectUrl();
    this.setState('IDLE');
          this.listeners.onVolumeChange?.(0);
        },
        onStopped: () => {
          this.revokeLastWebObjectUrl();
    this.setState('IDLE');
          this.listeners.onVolumeChange?.(0);
        },
        onError: () => {
          this.revokeLastWebObjectUrl();
    this.setState('IDLE');
          this.listeners.onVolumeChange?.(0);
        },
      });
    }
  }

  public async stopSpeaking(): Promise<void> {
    try {
      if (Platform.OS === 'web' && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      } else {
        await Speech.stop();
      }
    } catch {
      // ignore TTS stop error
    }
    if (this.currentState === 'SPEAKING') {
      this.revokeLastWebObjectUrl();
    this.setState('IDLE');
    }
    this.listeners.onVolumeChange?.(0);
  }

  // ==========================================================================
  // Remote Synthesized Audio Playback
  // ==========================================================================

  public async playAudioBase64(base64Data: string, mimeType = 'audio/wav'): Promise<void> {
    await this.stopPlayback();
    await this.stopSpeaking();

    this.setState('SPEAKING');
    const soundUri = `data:${mimeType};base64,${base64Data}`;

    if (
      Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      typeof window.Audio === 'function'
    ) {
      try {
        const audio = new window.Audio(soundUri);
        this.webPlaybackAudio = audio;
        audio.onended = () => {
          this.webPlaybackAudio = null;
          if (this.currentState === 'SPEAKING') {
            this.revokeLastWebObjectUrl();
    this.setState('IDLE');
          }
        };
        audio.onerror = () => {
          this.webPlaybackAudio = null;
          this.revokeLastWebObjectUrl();
    this.setState('IDLE');
        };
        await audio.play();
        return;
      } catch {
        this.webPlaybackAudio = null;
        this.revokeLastWebObjectUrl();
    this.setState('IDLE');
        return;
      }
    }

    const expoAudio = getExpoAudio();
    if (!expoAudio?.createAudioPlayer) {
      this.revokeLastWebObjectUrl();
    this.setState('IDLE');
      return;
    }

    try {
      const player = expoAudio.createAudioPlayer({ uri: soundUri });
      this.playbackSound = player;

      player.addListener(
        'playbackStatusUpdate',
        (status: { isLoaded?: boolean; didJustFinish?: boolean }) => {
          if (status.didJustFinish) {
            this.stopPlayback();
          }
        }
      );
      player.play();
    } catch {
      // Fallback: stop audio state
      this.revokeLastWebObjectUrl();
    this.setState('IDLE');
    }
  }

  public async stopPlayback(): Promise<void> {
    if (this.webPlaybackAudio) {
      try {
        this.webPlaybackAudio.pause();
        this.webPlaybackAudio.currentTime = 0;
      } catch {
        // ignore
      }
      this.webPlaybackAudio = null;
    }
    if (this.playbackSound) {
      try {
        this.playbackSound.pause();
        this.playbackSound.remove();
      } catch {
        // ignore
      }
      this.playbackSound = null;
    }
    if (this.currentState === 'SPEAKING') {
      this.revokeLastWebObjectUrl();
    this.setState('IDLE');
    }
  }
}

export const voiceService = new VoiceService();
