export type WorkspaceMode = 'sample' | 'workspace';

const DATABASE_NAME = 'tracepulse-local';
const DATABASE_VERSION = 1;
const STORE_NAME = 'settings';
const WORKSPACE_KEY = 'workspace';
const MODE_KEY = 'mode';

/** The saved workspace exists but cannot be used, as opposed to browser storage failing to open. */
export class SavedWorkspaceError extends Error {}

/** Another tab holds the database open at an older version, so the upgrade cannot start. */
export class StorageBlockedError extends Error {}

/** A write to browser storage failed. The message says what to do next; the cause is kept for debugging. */
export class StorageWriteError extends Error {
  constructor(message: string, readonly quota: boolean, cause: unknown) {
    super(message, { cause });
  }
}

const QUOTA_MESSAGE = 'Browser storage is full. Nothing was saved, and what is open now is unchanged. Export a backup, free up space on this device, then try again.';
const WRITE_MESSAGE = 'The browser could not save this. What is open now is unchanged. Export a backup, make sure this site is allowed to store data, then try again.';

function isQuotaError(error: unknown): boolean {
  return typeof error === 'object' && error !== null
    && ((error as { name?: unknown }).name === 'QuotaExceededError' || (error as { code?: unknown }).code === 22);
}

function writeFailure(error: unknown): StorageWriteError {
  if (error instanceof StorageWriteError) return error;
  const quota = isQuotaError(error);
  return new StorageWriteError(quota ? QUOTA_MESSAGE : WRITE_MESSAGE, quota, error);
}

interface WorkspaceRecord<T> {
  version: 1;
  data: T;
}

type Migration = (database: IDBDatabase, transaction: IDBTransaction) => void;

// Add one migration per database version. IndexedDB applies the whole upgrade
// transaction atomically, preserving existing workspace records on failure.
const migrations: Record<number, Migration> = {
  1: (database) => {
    database.createObjectStore(STORE_NAME);
  },
};

let databasePromise: Promise<IDBDatabase> | undefined;
let operations: Promise<void> = Promise.resolve();

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;

  databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    let blocked = false;
    request.onupgradeneeded = (event) => {
      const transaction = request.transaction;
      if (!transaction) return;
      for (let version = event.oldVersion + 1; version <= DATABASE_VERSION; version += 1) {
        migrations[version]?.(request.result, transaction);
      }
    };
    request.onerror = () => reject(request.error ?? new Error('Browser storage could not open.'));
    request.onblocked = () => {
      blocked = true;
      reject(new StorageBlockedError('Close other TracePulse tabs to update browser storage.'));
    };
    request.onsuccess = () => {
      const database = request.result;
      if (blocked) {
        database.close();
        return;
      }
      database.onversionchange = () => {
        database.close();
        databasePromise = undefined;
      };
      database.onclose = () => { databasePromise = undefined; };
      resolve(database);
    };
  }).catch((error: unknown) => {
    databasePromise = undefined;
    throw error;
  });

  return databasePromise;
}

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const result = operations.then(operation);
  operations = result.then(() => undefined, () => undefined);
  return result;
}

function storageError(transaction: IDBTransaction, request: IDBRequest | undefined, message: string): DOMException | Error {
  return transaction.error ?? (request?.readyState === 'done' ? request.error : null) ?? new Error(message);
}

async function readRecord<T>(key: string): Promise<T | undefined> {
  const database = await openDatabase();
  return new Promise<T | undefined>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).get(key);
    let value: T | undefined;
    request.onsuccess = () => { value = request.result as T | undefined; };
    transaction.oncomplete = () => resolve(value);
    transaction.onabort = () => reject(storageError(transaction, request, 'Browser storage read failed.'));
    transaction.onerror = () => reject(storageError(transaction, request, 'Browser storage read failed.'));
  });
}

async function writeRecords(records: Array<{ key: string; value?: unknown }>): Promise<void> {
  const database = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    let request: IDBRequest | undefined;
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(writeFailure(storageError(transaction, request, 'Browser storage write failed.')));
    transaction.onerror = () => reject(writeFailure(storageError(transaction, request, 'Browser storage write failed.')));
    try {
      for (const { key, value } of records) {
        request = value === undefined ? store.delete(key) : store.put(value, key);
      }
    } catch (error: unknown) {
      transaction.abort();
      reject(writeFailure(error));
    }
  });
}

export function loadWorkspace<T>(): Promise<T | null> {
  return serialize(async () => {
    const record = await readRecord<WorkspaceRecord<T>>(WORKSPACE_KEY);
    if (record === undefined) return null;
    if (!record || typeof record !== 'object' || record.version !== 1 || !Object.hasOwn(record, 'data')) {
      throw new SavedWorkspaceError('The saved workspace in this browser has an unsupported format. Clear it to start again, or import a backup file to replace it.');
    }
    return record.data ?? null;
  });
}

export function saveWorkspace<T>(data: T, options?: { mode?: WorkspaceMode }): Promise<void> {
  // Capture the call's value before it waits behind an earlier write.
  try {
    const record: WorkspaceRecord<T> = { version: 1, data: structuredClone(data) };
    const records: Array<{ key: string; value: unknown }> = [{ key: WORKSPACE_KEY, value: record }];
    if (options?.mode) records.push({ key: MODE_KEY, value: options.mode });
    return serialize(() => writeRecords(records));
  } catch (error: unknown) {
    return Promise.reject(writeFailure(error));
  }
}

export function clearWorkspace(): Promise<void> {
  return serialize(() => writeRecords([{ key: WORKSPACE_KEY }]));
}

export function loadMode(): Promise<WorkspaceMode> {
  return serialize(async () => {
    const mode = await readRecord<WorkspaceMode>(MODE_KEY);
    return mode === 'workspace' ? 'workspace' : 'sample';
  });
}

export function saveMode(mode: WorkspaceMode): Promise<void> {
  return serialize(() => writeRecords([{ key: MODE_KEY, value: mode }]));
}

export type PersistenceState = 'persistent' | 'not-persistent' | 'unsupported';

let persistenceAsked = false;

/** Whether the browser has already promised to keep this site's storage. Never prompts. */
export async function currentPersistence(): Promise<PersistenceState> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.persisted) return 'unsupported';
    return (await navigator.storage.persisted()) ? 'persistent' : 'not-persistent';
  } catch {
    return 'unsupported';
  }
}

/** Asks the browser once per page load to keep this site's storage, after the first successful save. */
export async function requestPersistence(): Promise<PersistenceState> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.persist) return 'unsupported';
    if (persistenceAsked) return await currentPersistence();
    persistenceAsked = true;
    return (await navigator.storage.persist()) ? 'persistent' : 'not-persistent';
  } catch {
    return 'unsupported';
  }
}
