/**
 * Frontend 401 Refresh Interceptor & Single-Flight Concurrency Tests
 */

// Node test runner polyfill for AsyncStorage's web implementation
if (typeof globalThis.window === 'undefined') {
  const memStore = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => (memStore.has(key) ? memStore.get(key) : null),
      setItem: (key, val) => memStore.set(key, String(val)),
      removeItem: (key) => memStore.delete(key),
      clear: () => memStore.clear(),
      get length() {
        return memStore.size;
      },
      key: (i) => Array.from(memStore.keys())[i] ?? null,
    },
  };
  globalThis.localStorage = globalThis.window.localStorage;
}

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  apiGet,
  apiPost,
  authApi,
  setAccessToken,
  getAccessToken,
  setRefreshToken,
  clearSession,
  authEvents,
} from '../src/services/api.ts';

const realFetch = globalThis.fetch;

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 401 ? 'Unauthorized' : 'OK',
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

afterEach(async () => {
  globalThis.fetch = realFetch;
  await setAccessToken(null);
  await setRefreshToken(null);
});

describe('Frontend 401 Refresh Interceptor', () => {
  it('automatically refreshes expired access token on 401 and retries request once', async () => {
    await setAccessToken('expired-access-token');
    let meAttempts = 0;
    let refreshCalls = 0;

    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith('/api/auth/refresh')) {
        refreshCalls += 1;
        assert.equal(init.credentials, 'include');
        return jsonResponse({
          access_token: 'fresh-access-token',
          refresh_token: 'fresh-refresh-token',
          token_type: 'bearer',
          expires_in: 1800,
          user_id: 'user-123',
        });
      }
      if (String(url).endsWith('/api/auth/me')) {
        meAttempts += 1;
        if (meAttempts === 1) {
          assert.equal(init.headers.Authorization, 'Bearer expired-access-token');
          return jsonResponse({ detail: 'Token expired' }, 401);
        }
        assert.equal(init.headers.Authorization, 'Bearer fresh-access-token');
        return jsonResponse({ id: 'user-123', email: 'test@lifelens.ai' });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const me = await apiGet('/api/auth/me');
    assert.equal(me.id, 'user-123');
    assert.equal(refreshCalls, 1);
    assert.equal(meAttempts, 2);
    assert.equal(getAccessToken(), 'fresh-access-token');
  });

  it('deduplicates concurrent 401 responses into a single /api/auth/refresh call', async () => {
    await setAccessToken('expired-token');
    let refreshCalls = 0;

    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith('/api/auth/refresh')) {
        refreshCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return jsonResponse({
          access_token: 'new-shared-token',
          refresh_token: 'new-refresh-token',
          token_type: 'bearer',
          expires_in: 1800,
          user_id: 'user-123',
        });
      }
      if (init.headers.Authorization === 'Bearer expired-token') {
        return jsonResponse({ detail: 'Expired' }, 401);
      }
      assert.equal(init.headers.Authorization, 'Bearer new-shared-token');
      return jsonResponse({ ok: true, path: url });
    };

    const [a, b, c] = await Promise.all([
      apiGet('/api/entries/'),
      apiGet('/api/analytics/summary'),
      apiGet('/api/auth/me'),
    ]);

    assert.equal(a.ok, true);
    assert.equal(b.ok, true);
    assert.equal(c.ok, true);
    assert.equal(refreshCalls, 1);
  });

  it('clears session and notifies unauthorized when refresh returns 401', async () => {
    await setAccessToken('expired-token');
    let unauthorizedFired = 0;
    const unsub = authEvents.onUnauthorized(() => {
      unauthorizedFired += 1;
    });

    globalThis.fetch = async (url) => {
      if (String(url).endsWith('/api/auth/refresh')) {
        return jsonResponse({ detail: 'Refresh token revoked' }, 401);
      }
      return jsonResponse({ detail: 'Expired' }, 401);
    };

    try {
      await assert.rejects(() => apiGet('/api/entries/'), /401/);
      assert.equal(getAccessToken(), null);
      assert.equal(unauthorizedFired, 1);
    } finally {
      unsub();
    }
  });

  it('does not attempt refresh on /api/auth/login 401', async () => {
    let refreshCalls = 0;
    let unauthorizedFired = 0;
    const unsub = authEvents.onUnauthorized(() => {
      unauthorizedFired += 1;
    });

    globalThis.fetch = async (url) => {
      if (String(url).endsWith('/api/auth/refresh')) {
        refreshCalls += 1;
        return jsonResponse({}, 401);
      }
      return jsonResponse({ detail: 'Incorrect email or password.' }, 401);
    };

    try {
      await assert.rejects(
        () => apiPost('/api/auth/login', 'username=a&password=b', true),
        /Incorrect email or password/
      );
      assert.equal(refreshCalls, 0);
      assert.equal(unauthorizedFired, 1);
    } finally {
      unsub();
    }
  });

  it('logout calls POST /api/auth/logout and clears local tokens', async () => {
    await setAccessToken('active-token');
    let logoutCalled = false;

    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith('/api/auth/logout')) {
        logoutCalled = true;
        assert.equal(init.method, 'POST');
        assert.equal(init.credentials, 'include');
        return jsonResponse({ message: 'Logged out' });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    await authApi.logout();
    assert.equal(logoutCalled, true);
    assert.equal(getAccessToken(), null);
    await clearSession();
  });
});
