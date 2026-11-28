/**
 * IndexedDB Web Storage Backend for LifeLens Offline Sync Engine (§7.5)
 *
 * Replaces AsyncStorage (6MB limit, non-durable) on Web with IndexedDB via `idb`.
 * Includes pre-write storage quota checks via `navigator.storage.estimate()` and
 * graceful `QuotaExceededError` handling.
 */

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { QueuedMutation } from '@/src/services/offlineSyncService';

const DB_NAME = 'lifelens-offline-db';
const DB_VERSION = 1;
const MIN_HEADROOM_BYTES = 256 * 1024; // 256 KB minimum safety headroom
const MAX_QUOTA_RATIO = 0.95;

export class OfflineStorageQuotaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OfflineStorageQuotaError';
  }
}

export interface StorageQuotaStatus {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  remainingBytes: number;
  hasSufficientSpace: boolean;
}

interface CacheRecord {
  key: string;
  entityType: string;
  dataJson: string;
  updatedAt: string;
}

interface LifeLensOfflineDB extends DBSchema {
  sync_outbox: {
    key: string;
    value: QueuedMutation;
    indexes: { 'by-createdAt': string };
  };
  offline_cache: {
    key: string;
    value: CacheRecord;
  };
}

let dbPromise: Promise<IDBPDatabase<LifeLensOfflineDB>> | null = null;

export function isIndexedDBAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

export async function getWebOutboxDb(): Promise<IDBPDatabase<LifeLensOfflineDB>> {
  if (!isIndexedDBAvailable()) {
    throw new Error('IndexedDB is not available in this runtime.');
  }
  if (!dbPromise) {
    dbPromise = openDB<LifeLensOfflineDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('sync_outbox')) {
          const outboxStore = db.createObjectStore('sync_outbox', { keyPath: 'id' });
          outboxStore.createIndex('by-createdAt', 'createdAt');
        }
        if (!db.objectStoreNames.contains('offline_cache')) {
          db.createObjectStore('offline_cache', { keyPath: 'key' });
        }
      },
    });
  }
  return dbPromise;
}

export function resetWebOutboxDbForTests(): void {
  dbPromise = null;
}

/**
 * Checks browser storage quota via `navigator.storage.estimate()` before writing.
 */
export async function checkStorageQuota(
  requiredBytes = 0,
  estimator?: () => Promise<{ usage?: number; quota?: number }>
): Promise<StorageQuotaStatus> {
  const estimateFn =
    estimator ||
    (typeof navigator !== 'undefined' && navigator.storage?.estimate
      ? () => navigator.storage.estimate()
      : null);

  if (!estimateFn) {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: Infinity,
      remainingBytes: Infinity,
      hasSufficientSpace: true,
    };
  }

  try {
    const { usage = 0, quota = Infinity } = await estimateFn();
    const remainingBytes = Math.max(0, quota - usage);
    const requiredWithHeadroom = Math.max(requiredBytes * 2, MIN_HEADROOM_BYTES);
    const ratioAfterWrite = quota > 0 && Number.isFinite(quota) ? (usage + requiredBytes) / quota : 0;
    const hasSufficientSpace =
      remainingBytes >= requiredWithHeadroom && ratioAfterWrite <= MAX_QUOTA_RATIO;

    return {
      supported: true,
      usageBytes: usage,
      quotaBytes: quota,
      remainingBytes,
      hasSufficientSpace,
    };
  } catch {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: Infinity,
      remainingBytes: Infinity,
      hasSufficientSpace: true,
    };
  }
}

export async function assertStorageQuota(
  payloadStr: string,
  estimator?: () => Promise<{ usage?: number; quota?: number }>
): Promise<void> {
  const byteSize =
    typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(payloadStr).length
      : payloadStr.length * 2;
  const status = await checkStorageQuota(byteSize, estimator);
  if (!status.hasSufficientSpace) {
    throw new OfflineStorageQuotaError(
      `Browser offline storage quota is nearly full (${Math.round(status.remainingBytes / 1024)} KB remaining). Sync pending items or free browser storage.`
    );
  }
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: string }).name;
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED';
}

export async function idbPutMutation(mutation: QueuedMutation): Promise<void> {
  await assertStorageQuota(JSON.stringify(mutation));
  const db = await getWebOutboxDb();
  try {
    await db.put('sync_outbox', mutation);
  } catch (err) {
    if (isQuotaExceededError(err)) {
      throw new OfflineStorageQuotaError(
        'Browser storage quota exceeded while queueing offline mutation.'
      );
    }
    throw err;
  }
}

export async function idbGetAllMutations(): Promise<QueuedMutation[]> {
  const db = await getWebOutboxDb();
  const rows = await db.getAllFromIndex('sync_outbox', 'by-createdAt');
  return rows;
}

export async function idbGetMutation(id: string): Promise<QueuedMutation | undefined> {
  const db = await getWebOutboxDb();
  return db.get('sync_outbox', id);
}

export async function idbDeleteCompletedMutations(): Promise<number> {
  const db = await getWebOutboxDb();
  const all = await db.getAll('sync_outbox');
  let removed = 0;
  const tx = db.transaction('sync_outbox', 'readwrite');
  for (const item of all) {
    if (item.status === 'COMPLETED') {
      await tx.store.delete(item.id);
      removed += 1;
    }
  }
  await tx.done;
  return removed;
}

export async function idbClearAllMutations(): Promise<void> {
  const db = await getWebOutboxDb();
  await db.clear('sync_outbox');
}

export async function idbPutCacheEntity(
  key: string,
  entityType: string,
  dataJson: string
): Promise<void> {
  await assertStorageQuota(dataJson);
  const db = await getWebOutboxDb();
  try {
    await db.put('offline_cache', {
      key,
      entityType,
      dataJson,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    if (isQuotaExceededError(err)) {
      throw new OfflineStorageQuotaError('Browser storage quota exceeded while caching entity.');
    }
    throw err;
  }
}

export async function idbGetCacheEntity(key: string): Promise<string | null> {
  const db = await getWebOutboxDb();
  const rec = await db.get('offline_cache', key);
  return rec ? rec.dataJson : null;
}
