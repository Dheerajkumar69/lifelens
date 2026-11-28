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

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  apiDelete,
  apiPost,
  setAccessToken,
  setCurrentUserId,
} from '../src/api/client.ts';
import { offlineSyncService } from '../src/services/offlineSyncService.ts';
import { queryCache } from '../src/utils/queryCache.ts';

describe('Frontend Client & Cache Hardening', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    await offlineSyncService.clearAll();
    offlineSyncService.setOnlineStatus(true);
    queryCache.invalidate();
    await setAccessToken('test-token');
    await setCurrentUserId('user-123');
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    await offlineSyncService.clearAll();
    queryCache.invalidate();
  });

  it('apiDelete never queues /api/auth/* requests into offline outbox on network failure', async () => {
    globalThis.fetch = async () => {
      throw new TypeError('Network request failed');
    };

    await assert.rejects(() => apiDelete('/api/auth/me'), /Network request failed/);
    const pending = await offlineSyncService.getPendingMutations();
    assert.equal(pending.length, 0);
  });

  it('apiPost never queues /api/assistant/* requests into offline outbox on timeout', async () => {
    globalThis.fetch = async () => {
      throw new Error('Request timed out after 8000ms: http://localhost:8000/api/assistant/chat');
    };

    await assert.rejects(
      () => apiPost('/api/assistant/chat', { message: 'hello' }),
      /timed out/
    );
    const pending = await offlineSyncService.getPendingMutations();
    assert.equal(pending.length, 0);
  });

  it('queryCache.invalidate() prevents stale in-flight fetches from repopulating cache after logout', async () => {
    let resolveFetch;
    const inflightPromise = queryCache.fetch(
      'dashboard:user-123',
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        })
    );

    // Simulate logout invalidating cache before the in-flight request resolves
    queryCache.invalidate();
    resolveFetch({ life_score: 88 });

    await inflightPromise;
    assert.equal(queryCache.get('dashboard:user-123'), undefined);
  });
});
