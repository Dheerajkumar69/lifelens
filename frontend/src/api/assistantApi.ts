/**
 * LifeLens Conversational Assistant & Voice API Module
 */

import {
  apiGet,
  apiPost,
  apiDelete,
  apiUpload,
  fetchWithAuthRetry,
} from './client';
import type {
  ChatMessage,
  ChatCardPayload,
  ChatSession,
  ChatSessionDetail,
  StarterPrompt,
  VoiceTranscribeResponse,
  VoiceSynthesizeRequest,
  VoiceSynthesizeResponse,
  VoiceChatResponse,
} from '@/src/types/api.types';

export type AudioFileInput = Blob | File | { uri: string; name: string; type: string };

export const voiceApi = {
  transcribe: async (audioFile: AudioFileInput): Promise<VoiceTranscribeResponse> => {
    const formData = new FormData();
    formData.append('file', audioFile as unknown as Blob);
    return apiUpload<VoiceTranscribeResponse>('/api/assistant/voice/transcribe', formData, 35000);
  },

  synthesize: async (data: VoiceSynthesizeRequest): Promise<VoiceSynthesizeResponse> => {
    return apiPost<VoiceSynthesizeResponse>('/api/assistant/voice/synthesize', data, false, {
      timeoutMs: 30000,
      skipOfflineQueue: true,
    });
  },

  chat: async (
    audioFile: AudioFileInput,
    sessionId?: string | null,
    voice = 'alloy',
    speed = 1.0
  ): Promise<VoiceChatResponse> => {
    const formData = new FormData();
    formData.append('file', audioFile as unknown as Blob);
    if (sessionId) formData.append('session_id', sessionId);
    formData.append('voice', voice);
    formData.append('speed', String(speed));
    return apiUpload<VoiceChatResponse>('/api/assistant/voice/chat', formData, 35000);
  },
};

export const assistantApi = {
  sendMessage: async (message: string, sessionId?: string | null): Promise<ChatMessage> => {
    return apiPost(
      '/api/assistant/chat',
      {
        message,
        session_id: sessionId ?? null,
      },
      false,
      { timeoutMs: 30000, skipOfflineQueue: true }
    );
  },

  streamMessage: async (
    message: string,
    sessionId: string | null,
    onToken: (token: string) => void,
    onCard?: (card: ChatCardPayload) => void,
    onDone?: (info: {
      id?: string;
      session_id?: string;
      message_id?: string;
      suggested_actions?: string[];
    }) => void,
    callbacks?: {
      onStatus?: (status: { status: string; message?: string }) => void;
      onTool?: (tool: { tool: string; status?: string }) => void;
    }
  ): Promise<void> => {
    const query = new URLSearchParams();
    query.set('message', message);
    if (sessionId) query.set('session_id', sessionId);

    const path = `/api/assistant/chat/stream?${query.toString()}`;
    const response = await fetchWithAuthRetry(
      path,
      (headers) => ({ headers }),
      {
        extraHeaders: { Accept: 'text/event-stream' },
        omitContentType: true,
        timeoutMs: 30000,
      }
    );
    if (!response.ok) {
      throw new Error(`Streaming failed (${response.status})`);
    }

    let receivedDone = false;
    let streamError: string | null = null;

    const processLine = (
      line: string,
      state: { currentEvent: string }
    ) => {
      if (line.startsWith('event: ')) {
        state.currentEvent = line.replace('event: ', '').trim();
      } else if (line.startsWith('data: ')) {
        const dataStr = line.replace('data: ', '').trim();
        try {
          const data = JSON.parse(dataStr);
          if (state.currentEvent === 'status' && callbacks?.onStatus) {
            callbacks.onStatus(data);
          } else if (state.currentEvent === 'tool' && data.tool && callbacks?.onTool) {
            callbacks.onTool(data);
          } else if (state.currentEvent === 'token' && data.token) {
            onToken(data.token);
          } else if (state.currentEvent === 'card' && onCard) {
            const cardPayload = data.card ?? (data.card_type ? data : null);
            if (cardPayload) onCard(cardPayload);
          } else if (state.currentEvent === 'done') {
            receivedDone = true;
            if (onDone) onDone(data);
          } else if (state.currentEvent === 'error') {
            streamError = data.error || 'Stream error';
          }
        } catch {
          // Ignore non-json lines
        }
      }
    };

    const parseState = { currentEvent: '' };

    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      const READ_TIMEOUT_MS = 30000;

      try {
        while (true) {
          let readTimer: ReturnType<typeof setTimeout> | undefined;
          const { done, value } = await Promise.race([
            reader.read(),
            new Promise<never>((_, reject) => {
              readTimer = setTimeout(
                () => reject(new Error('SSE stream read timed out.')),
                READ_TIMEOUT_MS
              );
            }),
          ]).finally(() => {
            if (readTimer) clearTimeout(readTimer);
          });
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            processLine(line, parseState);
          }
        }
        if (buffer.trim()) {
          processLine(buffer, parseState);
        }
      } finally {
        try {
          await reader.cancel();
        } catch {
          // ignore reader cancel error
        }
      }
    } else {
      const fullText = await response.text();
      const lines = fullText.split('\n');
      for (const line of lines) {
        processLine(line, parseState);
      }
    }

    if (streamError) {
      throw new Error(streamError);
    }
    if (!receivedDone) {
      throw new Error('SSE connection dropped before completion.');
    }
  },

  listSessions: async (page = 1, pageSize = 20): Promise<ChatSession[]> => {
    const params = new URLSearchParams();
    params.set('page', String(page));
    params.set('page_size', String(pageSize));
    return apiGet(`/api/assistant/sessions?${params}`);
  },

  createSession: async (title?: string): Promise<ChatSession> => {
    return apiPost('/api/assistant/sessions', { title: title ?? 'New Conversation' });
  },

  getSession: async (sessionId: string): Promise<ChatSessionDetail> => {
    return apiGet(`/api/assistant/sessions/${sessionId}`);
  },

  deleteSession: async (sessionId: string): Promise<void> => {
    return apiDelete(`/api/assistant/sessions/${sessionId}`);
  },

  clearHistory: async (): Promise<void> => {
    return apiDelete('/api/assistant/history');
  },

  getStarterPrompts: async (): Promise<StarterPrompt[]> => {
    return apiGet('/api/assistant/prompts');
  },

  getGeminiStatus: async (): Promise<{
    is_configured: boolean;
    api_key_status?: string;
    provider: string;
    model: string;
    status: string;
  }> => {
    return apiGet('/api/assistant/gemini/status');
  },

  voice: {
    transcribe: (audioFile: AudioFileInput) => voiceApi.transcribe(audioFile),
    synthesize: (data: VoiceSynthesizeRequest) => voiceApi.synthesize(data),
    chat: (audioFile: AudioFileInput, sessionId?: string | null, voice = 'alloy', speed = 1.0) =>
      voiceApi.chat(audioFile, sessionId, voice, speed),
  },
};
