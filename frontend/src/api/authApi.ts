/**
 * LifeLens Authentication API Module
 */

import { secureStorage } from '@/src/services/secureStore';
import {
  apiGet,
  apiPost,
  apiPatch,
  apiDelete,
  fetchWithAuthRetry,
  handleResponseError,
  setAccessToken,
  setRefreshToken,
  setCurrentUserId,
  refreshAccessToken,
  fetchWithTimeout,
  getBaseUrl,
  TOKEN_STORAGE_KEY,
  REFRESH_TOKEN_STORAGE_KEY,
  USER_ID_STORAGE_KEY,
  getAccessToken,
  getRefreshToken,
} from './client';
import type {
  DemoDataClearResponse,
  DemoDataSeedResponse,
  RegisterExtras,
  TokenResponse,
  User,
  UserSettingsUpdate,
} from '@/src/types/api.types';
import { queryCache } from '@/src/utils/queryCache';
import { isNativePlatform, isTestEnvironment } from '@/src/utils/platform';

export const authApi = {
  /**
   * Login with email + password. Stores the returned tokens securely.
   */
  login: async (email: string, password: string): Promise<TokenResponse> => {
    const body = `username=${encodeURIComponent(email)}&password=${encodeURIComponent(password)}`;
    const data = await apiPost<TokenResponse>('/api/auth/login', body, true);
    await setAccessToken(data.access_token);
    await setRefreshToken(data.refresh_token ?? null);
    await setCurrentUserId(data.user_id);
    queryCache.invalidate();
    return data;
  },

  /**
   * Register a new user account and persist tokens securely.
   */
  register: async (
    email: string,
    password: string,
    fullName?: string,
    extras?: RegisterExtras
  ): Promise<TokenResponse> => {
    const data = await apiPost<TokenResponse>('/api/auth/register', {
      email,
      password,
      full_name: fullName,
      ...extras,
    });
    await setAccessToken(data.access_token);
    await setRefreshToken(data.refresh_token ?? null);
    await setCurrentUserId(data.user_id);
    queryCache.invalidate();
    return data;
  },

  /**
   * Load 35 days of realistic demo data for first-time exploration.
   */
  loadDemoData: async (reset = false): Promise<DemoDataSeedResponse> => {
    const res = await apiPost<DemoDataSeedResponse>(`/api/auth/demo-data?reset=${reset}`, {});
    queryCache.invalidate();
    return res;
  },

  /**
   * Clear sample/demo entries and insights for the authenticated user.
   */
  clearDemoData: async (): Promise<DemoDataClearResponse> => {
    const response = await fetchWithAuthRetry('/api/auth/demo-data', (headers) => ({
      method: 'DELETE',
      headers,
    }));
    if (!response.ok) {
      await handleResponseError('DELETE', '/api/auth/demo-data', response);
    }
    queryCache.invalidate();
    return response.json() as Promise<DemoDataClearResponse>;
  },

  /**
   * Fetch the currently authenticated user's profile (SWR cached for 2 minutes).
   */
  me: async (forceRefresh = false): Promise<User> => {
    const fetcher = async (): Promise<User> => {
      const user = await apiGet<User>('/api/auth/me');
      await setCurrentUserId(user.id);
      return user;
    };
    if (isTestEnvironment()) {
      return fetcher();
    }
    return queryCache.fetch<User>('auth:me', fetcher, {
      staleTime: 2 * 60 * 1000,
      forceRefresh,
    });
  },

  /**
   * Update user profile, onboarding status, monthly budget, and currency preferences.
   */
  updateSettings: async (payload: UserSettingsUpdate): Promise<User> => {
    const updated = await apiPatch<User>('/api/auth/settings', payload);
    queryCache.invalidate();
    return updated;
  },

  /**
   * Restore user session from persistent secure storage (or HttpOnly cookie on web)
   * and validate with /api/auth/me (auto-refreshing expired access tokens).
   * Returns User if session is valid and verified, or null if unauthenticated.
   */
  restoreSession: async (): Promise<User | null> => {
    try {
      const token = await secureStorage.getItem(TOKEN_STORAGE_KEY);
      if (isNativePlatform()) {
        const storedRefresh = await secureStorage.getItem(REFRESH_TOKEN_STORAGE_KEY);
        if (storedRefresh) {
          await setRefreshToken(storedRefresh);
        }
      }
      if (!token) {
        const refreshed = await refreshAccessToken();
        if (!refreshed) {
          await setAccessToken(null);
          await setCurrentUserId(null);
          return null;
        }
      } else {
        await setAccessToken(token);
      }
      const storedUserId = await secureStorage.getItem(USER_ID_STORAGE_KEY);
      await setCurrentUserId(storedUserId);

      try {
        const user = await authApi.me();
        return user;
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        // Explicit 401/403 means both access & refresh tokens are revoked or expired
        if (message.includes('401') || message.includes('403')) {
          await authApi.logout();
          return null;
        }
        // If offline/network failure, keep token in memory for offline mode
        return null;
      }
    } catch (err) {
      console.warn('[LifeLens AuthApi] Failed to restore session from secure storage:', err);
      return null;
    }
  },

  /**
   * Get the stored access token from secure storage or memory.
   */
  getStoredToken: async (): Promise<string | null> => {
    try {
      const stored = await secureStorage.getItem(TOKEN_STORAGE_KEY);
      if (stored) {
        await setAccessToken(stored);
        return stored;
      }
    } catch {
      // Fallback to memory
    }
    return getAccessToken();
  },

  /**
   * Revoke the active refresh token on the server (best-effort) and clear local tokens.
   */
  logout: async (): Promise<void> => {
    const refreshToken =
      getRefreshToken() ||
      (isNativePlatform() ? await secureStorage.getItem(REFRESH_TOKEN_STORAGE_KEY).catch(() => null) : null);
    try {
      await fetchWithTimeout(`${getBaseUrl()}/api/auth/logout`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(refreshToken ? { refresh_token: refreshToken } : {}),
      });
    } catch {
      // Best-effort server revocation; always clear local session
    }
    await setAccessToken(null);
    await setRefreshToken(null);
    await setCurrentUserId(null);
    queryCache.invalidate();
  },

  forgotPassword: async (email: string): Promise<{ message: string }> => {
    return apiPost('/api/auth/forgot-password', { email });
  },

  resetPassword: async (token: string, newPassword: string): Promise<{ message: string }> => {
    return apiPost('/api/auth/reset-password', { token, new_password: newPassword });
  },

  verifyEmail: async (token: string): Promise<{ message: string; email_verified: boolean }> => {
    return apiPost('/api/auth/verify-email', { token });
  },

  resendVerification: async (): Promise<{ message: string; email_verified: boolean }> => {
    return apiPost('/api/auth/resend-verification', {});
  },

  deleteAccount: async (): Promise<void> => {
    await apiDelete('/api/auth/me');
    await setAccessToken(null);
    await setRefreshToken(null);
    await setCurrentUserId(null);
    queryCache.invalidate();
  },
};
