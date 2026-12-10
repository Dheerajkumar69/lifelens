/**
 * LifeLens API Client Core Transport
 *
 * Provides:
 * - Robust fetch with configurable timeouts and AbortController
 * - Hardware-backed secure token management via secureStorage
 * - Global HTTP 401/403 session expiration interceptor
 * - Offline-first mutation queue interceptor for transparent background synchronization
 */

import { CONFIG, setApiUrl as setConfigApiUrl } from '@/src/config';
import { secureStorage } from '@/src/services/secureStore';
import { offlineSyncService } from '@/src/services/offlineSyncService';
import { authEvents } from '@/src/services/authEvents';
import { queryCache } from '@/src/utils/queryCache';
import { isNativePlatform } from '@/src/utils/platform';

export const TOKEN_STORAGE_KEY = '@lifelens_access_token';
export const REFRESH_TOKEN_STORAGE_KEY = '@lifelens_refresh_token';
export const USER_ID_STORAGE_KEY = '@lifelens_user_id';

let _accessToken: string | null = null;
let _refreshToken: string | null = null;
let _currentUserId: string | null = null;
let _refreshPromise: Promise<string | null> | null = null;
let _sessionEpoch = 0;

export async function setCurrentUserId(userId: string | null): Promise<void> {
  _currentUserId = userId;
  try {
    if (userId) {
      await secureStorage.setItem(USER_ID_STORAGE_KEY, userId);
    } else {
      await secureStorage.deleteItem(USER_ID_STORAGE_KEY);
    }
  } catch (err) {
    console.warn('[LifeLens Client] Failed to persist user id in secure storage:', err);
  }
}

export function getCurrentUserId(): string | null {
  return _currentUserId;
}

export async function setAccessToken(token: string | null): Promise<void> {
  _accessToken = token;
  try {
    if (token) {
      await secureStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      await secureStorage.deleteItem(TOKEN_STORAGE_KEY);
    }
  } catch (err) {
    console.warn('[LifeLens Client] Failed to persist access token in secure storage:', err);
  }
}

export function getAccessToken(): string | null {
  return _accessToken;
}

export async function setRefreshToken(token: string | null): Promise<void> {
  _refreshToken = token;
  // On Web, the refresh token lives in an HttpOnly cookie; avoid writing it to AsyncStorage/localStorage.
  if (!isNativePlatform()) {
    return;
  }
  try {
    if (token) {
      await secureStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, token);
    } else {
      await secureStorage.deleteItem(REFRESH_TOKEN_STORAGE_KEY);
    }
  } catch (err) {
    console.warn('[LifeLens Client] Failed to persist refresh token in secure storage:', err);
  }
}

export function getRefreshToken(): string | null {
  return _refreshToken;
}

export { authEvents };

export async function clearSession(): Promise<void> {
  _sessionEpoch += 1;
  _accessToken = null;
  _refreshToken = null;
  _currentUserId = null;
  try {
    await secureStorage.deleteItem(TOKEN_STORAGE_KEY);
    await secureStorage.deleteItem(USER_ID_STORAGE_KEY);
    if (isNativePlatform()) {
      await secureStorage.deleteItem(REFRESH_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore secure storage deletion errors on teardown
  }
  queryCache.invalidate();
  authEvents.notifyUnauthorized();
}

export const REQUEST_TIMEOUT_MS = 8000;

export function getBaseUrl(): string {
  return CONFIG.API_URL;
}

export function setBaseUrl(url: string | null): void {
  setConfigApiUrl(url);
}

export const BASE_URL = CONFIG.API_URL;

export async function handleResponseError(
  method: string,
  path: string,
  res: Response
): Promise<never> {
  // Global 401 Session Interceptor: automatically tear down session and broadcast event
  // (reached only after refresh attempt has failed or been skipped for auth endpoints)
  if (res.status === 401) {
    await clearSession();
  }

  let errorDetail = '';
  try {
    const errorJson = await res.json();
    if (typeof errorJson === 'object' && errorJson !== null) {
      if (typeof errorJson.detail === 'string') {
        errorDetail = errorJson.detail;
      } else if (Array.isArray(errorJson.detail)) {
        errorDetail = errorJson.detail
          .map((d: { msg?: string }) => d.msg || JSON.stringify(d))
          .join('; ');
      } else {
        errorDetail = JSON.stringify(errorJson);
      }
    }
  } catch {
    // response was not JSON
  }
  const message = errorDetail
    ? `${method} ${path} failed (${res.status}): ${errorDetail}`
    : `${method} ${path} failed: ${res.status} ${res.statusText}`;
  throw new Error(message);
}

const AUTH_LIFECYCLE_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/refresh',
  '/api/auth/logout',
  '/api/auth/forgot-password',
  '/api/auth/reset-password',
]);

function isAuthLifecyclePath(path: string): boolean {
  const cleanPath = path.split('?')[0];
  return AUTH_LIFECYCLE_PATHS.has(cleanPath);
}

/**
 * Single-flight refresh token exchange.
 * Deduplicates concurrent 401s so only one POST /api/auth/refresh request is sent.
 * Returns the new access token on success, or null if refresh credentials are invalid/missing.
 * Throws on network/timeout errors so offline mode does not wipe local credentials.
 */
export async function hydrateSessionFromStorage(): Promise<{ userId: string | null; token: string | null }> {
  if (!_accessToken) {
    try {
      const storedToken = await secureStorage.getItem(TOKEN_STORAGE_KEY);
      if (storedToken) {
        _accessToken = storedToken;
      }
    } catch {
      // Ignore storage read errors
    }
  }
  if (!_currentUserId) {
    try {
      const storedUserId = await secureStorage.getItem(USER_ID_STORAGE_KEY);
      if (storedUserId) {
        _currentUserId = storedUserId;
      }
    } catch {
      // Ignore storage read errors
    }
  }
  if (!_accessToken && _currentUserId && isNativePlatform()) {
    try {
      await refreshAccessToken();
    } catch {
      // Offline or expired refresh token
    }
  }
  return { userId: _currentUserId, token: _accessToken };
}

export async function refreshAccessToken(): Promise<string | null> {
  if (_refreshPromise) {
    return _refreshPromise;
  }

  const epochAtStart = _sessionEpoch;
  _refreshPromise = (async () => {
    let tokenToSend = _refreshToken;
    if (isNativePlatform() && !tokenToSend) {
      try {
        tokenToSend = await secureStorage.getItem(REFRESH_TOKEN_STORAGE_KEY);
        if (tokenToSend) {
          _refreshToken = tokenToSend;
        }
      } catch {
        // Ignore storage read errors
      }
    }

    // On native platforms there is no browser cookie jar, so a stored refresh token is required.
    if (isNativePlatform() && !tokenToSend) {
      return null;
    }

    const res = await fetchWithTimeout(`${getBaseUrl()}/api/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(tokenToSend ? { refresh_token: tokenToSend } : {}),
    });

    if (res.status === 401 || res.status === 403) {
      return null;
    }
    if (!res.ok) {
      throw new Error(`Token refresh failed (${res.status})`);
    }

    const data = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      user_id?: string;
    };
    if (!data.access_token || _sessionEpoch !== epochAtStart) {
      return null;
    }

    await setAccessToken(data.access_token);
    if (data.refresh_token) {
      await setRefreshToken(data.refresh_token);
    }
    if (data.user_id) {
      await setCurrentUserId(data.user_id);
    }
    return data.access_token;
  })().finally(() => {
    _refreshPromise = null;
  });

  return _refreshPromise;
}

export async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = REQUEST_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const callerSignal = options.signal;
  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort();
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      if (callerSignal?.aborted) {
        throw err;
      }
      throw new Error(`Request timed out after ${timeoutMs}ms: ${url}`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }
}

export function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...extra };
  if (_accessToken) headers['Authorization'] = `Bearer ${_accessToken}`;
  return headers;
}

export async function fetchWithAuthRetry(
  path: string,
  buildOptions: (headers: Record<string, string>) => RequestInit,
  options?: { extraHeaders?: Record<string, string>; omitContentType?: boolean; timeoutMs?: number }
): Promise<Response> {
  const buildHeaders = () => {
    if (options?.omitContentType) {
      const h: Record<string, string> = { ...(options.extraHeaders || {}) };
      if (_accessToken) h['Authorization'] = `Bearer ${_accessToken}`;
      return h;
    }
    return authHeaders(options?.extraHeaders);
  };

  const url = `${getBaseUrl()}${path}`;
  const timeoutMs = options?.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const res = await fetchWithTimeout(url, buildOptions(buildHeaders()), timeoutMs);

  if (res.status === 401 && !isAuthLifecyclePath(path)) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      return fetchWithTimeout(url, buildOptions(buildHeaders()), timeoutMs);
    }
  }
  return res;
}

export async function apiGet<T>(path: string): Promise<T> {
  const res = await fetchWithAuthRetry(path, (headers) => ({
    method: 'GET',
    headers,
  }));
  if (!res.ok) await handleResponseError('GET', path, res);
  return res.json() as Promise<T>;
}

export async function apiGetText(path: string): Promise<string> {
  const res = await fetchWithAuthRetry(
    path,
    (headers) => ({
      method: 'GET',
      headers,
    }),
    { extraHeaders: { Accept: 'text/html, text/plain, */*' } }
  );
  if (!res.ok) await handleResponseError('GET', path, res);
  return res.text();
}

export async function apiPost<T>(
  path: string,
  body: unknown,
  formEncoded = false,
  options?: { timeoutMs?: number; skipOfflineQueue?: boolean }
): Promise<T> {
  const isAuth = path.startsWith('/api/auth');
  const skipOffline = options?.skipOfflineQueue ?? (isAuth || path.startsWith('/api/assistant'));
  if (!skipOffline && !offlineSyncService.isOnline()) {
    const queued = await offlineSyncService.enqueueMutation(path, 'POST', body, _currentUserId);
    return { queued: true, mutationId: queued.id, optimistic: true } as unknown as T;
  }
  try {
    const fetchOpts: { extraHeaders?: Record<string, string>; omitContentType?: boolean; timeoutMs?: number } = formEncoded
      ? { extraHeaders: { 'Content-Type': 'application/x-www-form-urlencoded' }, omitContentType: true, timeoutMs: options?.timeoutMs }
      : { timeoutMs: options?.timeoutMs };
    const res = await fetchWithAuthRetry(
      path,
      (headers) => ({
        method: 'POST',
        credentials: isAuth ? 'include' : undefined,
        headers,
        body: formEncoded ? (body as string) : JSON.stringify(body),
      }),
      fetchOpts
    );
    if (!res.ok) await handleResponseError('POST', path, res);
    return res.json() as Promise<T>;
  } catch (err: unknown) {
    if (
      !skipOffline &&
      (err instanceof TypeError ||
        (err instanceof Error &&
          (err.name === 'AbortError' ||
            err.message.includes('timed out') ||
            err.message.includes('fetch') ||
            err.message.includes('Network') ||
            err.message.includes('Failed to fetch'))))
    ) {
      const queued = await offlineSyncService.enqueueMutation(path, 'POST', body, _currentUserId);
      return { queued: true, mutationId: queued.id, optimistic: true } as unknown as T;
    }
    throw err;
  }
}

export async function apiUpload<T>(path: string, formData: FormData, timeoutMs?: number): Promise<T> {
  const res = await fetchWithAuthRetry(
    path,
    (headers) => ({
      method: 'POST',
      headers,
      body: formData,
    }),
    { omitContentType: true, timeoutMs }
  );
  if (!res.ok) await handleResponseError('POST', path, res);
  return res.json() as Promise<T>;
}

export async function apiPut<T>(path: string, body: unknown): Promise<T> {
  const isAuth = path.startsWith('/api/auth');
  if (!isAuth && !offlineSyncService.isOnline()) {
    const queued = await offlineSyncService.enqueueMutation(path, 'PUT', body, _currentUserId);
    return { queued: true, mutationId: queued.id, optimistic: true } as unknown as T;
  }
  try {
    const res = await fetchWithAuthRetry(path, (headers) => ({
      method: 'PUT',
      headers,
      body: JSON.stringify(body),
    }));
    if (!res.ok) await handleResponseError('PUT', path, res);
    return res.json() as Promise<T>;
  } catch (err: unknown) {
    if (
      !isAuth &&
      (err instanceof TypeError ||
        (err instanceof Error &&
          (err.name === 'AbortError' ||
            err.message.includes('timed out') ||
            err.message.includes('fetch') ||
            err.message.includes('Network') ||
            err.message.includes('Failed to fetch'))))
    ) {
      const queued = await offlineSyncService.enqueueMutation(path, 'PUT', body, _currentUserId);
      return { queued: true, mutationId: queued.id, optimistic: true } as unknown as T;
    }
    throw err;
  }
}

export async function apiPatch<T>(path: string, body: unknown): Promise<T> {
  const res = await fetchWithAuthRetry(path, (headers) => ({
    method: 'PATCH',
    headers,
    body: JSON.stringify(body),
  }));
  if (!res.ok) await handleResponseError('PATCH', path, res);
  return res.json() as Promise<T>;
}

export async function apiDelete(path: string): Promise<void> {
  const isAuth = path.startsWith('/api/auth');
  if (!isAuth && !offlineSyncService.isOnline()) {
    await offlineSyncService.enqueueMutation(path, 'DELETE', {}, _currentUserId);
    return;
  }
  try {
    const res = await fetchWithAuthRetry(path, (headers) => ({
      method: 'DELETE',
      headers,
    }));
    if (!res.ok) await handleResponseError('DELETE', path, res);
  } catch (err: unknown) {
    if (
      !isAuth &&
      (err instanceof TypeError ||
        (err instanceof Error &&
          (err.name === 'AbortError' ||
            err.message.includes('timed out') ||
            err.message.includes('fetch') ||
            err.message.includes('Network') ||
            err.message.includes('Failed to fetch'))))
    ) {
      await offlineSyncService.enqueueMutation(path, 'DELETE', {}, _currentUserId);
      return;
    }
    throw err;
  }
}
