// @vitest-environment node
import { forceCloseDatabase, IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
  vi.stubGlobal('indexedDB', new IDBFactory());
});

describe('browser workspace storage', () => {
  it('starts in sample mode with no workspace', async () => {
    const storage = await import('../local/workspace.js');
    expect(await storage.loadWorkspace()).toBeNull();
    expect(await storage.loadMode()).toBe('sample');
  });

  it('persists workspace and mode across a module reload', async () => {
    let storage = await import('../local/workspace.js');
    const data = { traces: [{ id: 'a', duration: 12 }], services: ['checkout'] };
    await storage.saveWorkspace(data, { mode: 'workspace' });
    vi.resetModules();
    storage = await import('../local/workspace.js');
    expect(await storage.loadWorkspace<typeof data>()).toEqual(data);
    expect(await storage.loadMode()).toBe('workspace');
  });

  it('keeps sample selection independent from workspace data', async () => {
    const storage = await import('../local/workspace.js');
    await storage.saveWorkspace({ rows: [1, 2] }, { mode: 'workspace' });
    await storage.saveMode('sample');
    expect(await storage.loadWorkspace()).toEqual({ rows: [1, 2] });
    await storage.saveMode('workspace');
    await storage.clearWorkspace();
    expect(await storage.loadWorkspace()).toBeNull();
    expect(await storage.loadMode()).toBe('workspace');
  });

  it('orders overlapping writes and snapshots input at the call', async () => {
    const storage = await import('../local/workspace.js');
    const firstData = { rows: [1] };
    const firstWrite = storage.saveWorkspace(firstData);
    firstData.rows.push(99);
    expect(await storage.loadWorkspace()).toEqual({ rows: [1] });
    const secondWrite = storage.saveWorkspace({ rows: [2] });
    const clear = storage.clearWorkspace();
    const lastWrite = storage.saveWorkspace({ rows: [3] });
    const modeWrite = storage.saveMode('workspace');
    expect(await storage.loadWorkspace()).toEqual({ rows: [3] });
    await Promise.all([firstWrite, secondWrite, clear, lastWrite, modeWrite]);
    expect(await storage.loadMode()).toBe('workspace');
  });

  it('retains saved data after a failed transaction and accepts a later write', async () => {
    const storage = await import('../local/workspace.js');
    await storage.saveWorkspace({ rows: ['saved'] });
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (this: IDBObjectStore, ...args) {
      const request = put.apply(this, args);
      this.transaction.abort();
      return request;
    });
    await expect(storage.saveWorkspace({ rows: ['failed'] })).rejects.toThrow();
    expect(await storage.loadWorkspace()).toEqual({ rows: ['saved'] });
    await storage.saveWorkspace({ rows: ['recovered'] });
    expect(await storage.loadWorkspace()).toEqual({ rows: ['recovered'] });
  });

  it('rolls back workspace and mode together when either write fails', async () => {
    const storage = await import('../local/workspace.js');
    await storage.saveWorkspace({ rows: ['saved'] }, { mode: 'sample' });
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
      if (args[1] === 'mode') throw new DOMException('Browser storage is full.', 'QuotaExceededError');
      return put.apply(this, args);
    });
    await expect(storage.saveWorkspace({ rows: ['failed'] }, { mode: 'workspace' })).rejects.toThrow('Browser storage is full.');
    expect(await storage.loadWorkspace()).toEqual({ rows: ['saved'] });
    expect(await storage.loadMode()).toBe('sample');
  });

  it('rejects uncloneable input without replacing saved data', async () => {
    const storage = await import('../local/workspace.js');
    await storage.saveWorkspace({ rows: ['saved'] });
    await expect(storage.saveWorkspace({ callback: () => undefined })).rejects.toThrow();
    expect(await storage.loadWorkspace()).toEqual({ rows: ['saved'] });
  });

  it('reopens browser storage after an unexpected connection close', async () => {
    const open = vi.spyOn(indexedDB, 'open');
    const storage = await import('../local/workspace.js');
    await storage.saveWorkspace({ rows: ['saved'] });
    forceCloseDatabase(open.mock.results[0].value.result);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(await storage.loadWorkspace()).toEqual({ rows: ['saved'] });
    await storage.saveWorkspace({ rows: ['recovered'] });
    expect(await storage.loadWorkspace()).toEqual({ rows: ['recovered'] });
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('rejects an unsupported saved record and permits explicit replacement', async () => {
    const open = vi.spyOn(indexedDB, 'open');
    const storage = await import('../local/workspace.js');
    await storage.saveWorkspace({ rows: ['saved'] });
    const database: IDBDatabase = open.mock.results[0].value.result;
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('settings', 'readwrite');
      transaction.objectStore('settings').put({ version: 99, data: { rows: ['unsupported'] } }, 'workspace');
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    await expect(storage.loadWorkspace()).rejects.toThrow('unsupported format');
    await storage.saveWorkspace({ rows: ['recovered'] }, { mode: 'workspace' });
    expect(await storage.loadWorkspace()).toEqual({ rows: ['recovered'] });
    expect(await storage.loadMode()).toBe('workspace');
  });

  describe('storage failures', () => {
    it('tells the user to export a backup and free space when the quota is exceeded, and keeps what was saved', async () => {
      const storage = await import('../local/workspace.js');
      await storage.saveWorkspace({ rows: ['saved'] });
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); });
      const failure = await storage.saveWorkspace({ rows: ['too big'] }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(storage.StorageWriteError);
      expect((failure as InstanceType<typeof storage.StorageWriteError>).quota).toBe(true);
      expect((failure as Error).message).toContain('Browser storage is full.');
      expect((failure as Error).message).toContain('Export a backup, free up space on this device');
      vi.restoreAllMocks();
      expect(await storage.loadWorkspace()).toEqual({ rows: ['saved'] });
    });

    it('gives any other write failure a message with the same two next steps', async () => {
      const storage = await import('../local/workspace.js');
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('Disk error', 'UnknownError'); });
      const failure = await storage.saveMode('workspace').catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(storage.StorageWriteError);
      expect((failure as InstanceType<typeof storage.StorageWriteError>).quota).toBe(false);
      expect((failure as Error).message).toMatch(/Export a backup.*try again/);
      expect(((failure as Error).cause as DOMException).name).toBe('UnknownError');
    });

    it('reports a blocked upgrade as a message about other tabs', async () => {
      vi.stubGlobal('indexedDB', { open: () => {
        const request: { onblocked?: () => void } = {};
        queueMicrotask(() => request.onblocked?.());
        return request;
      } });
      const storage = await import('../local/workspace.js');
      const failure = await storage.loadMode().catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(storage.StorageBlockedError);
      expect((failure as Error).message).toBe('Close other TracePulse tabs to update browser storage.');
    });

    it('closes its connection when another tab upgrades the database, so the upgrade is not blocked', async () => {
      const storage = await import('../local/workspace.js');
      await storage.saveWorkspace({ rows: ['saved'] });
      const blocked = vi.fn();
      const upgraded = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tracepulse-local', 2);
        request.onblocked = blocked;
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result);
      });
      expect(blocked).not.toHaveBeenCalled();
      expect(upgraded.version).toBe(2);
      upgraded.close();
    });
  });

  describe('persistent storage', () => {
    const storageApi = (persisted: boolean, grants: boolean) => ({ persist: vi.fn(async () => grants), persisted: vi.fn(async () => persisted) });

    it('asks the browser once, however many times it is called', async () => {
      const api = storageApi(false, true);
      vi.stubGlobal('navigator', { storage: api });
      const storage = await import('../local/workspace.js');
      expect(await storage.requestPersistence()).toBe('persistent');
      api.persisted.mockResolvedValue(true);
      expect(await storage.requestPersistence()).toBe('persistent');
      expect(api.persist).toHaveBeenCalledTimes(1);
    });

    it('reports a refusal plainly', async () => {
      vi.stubGlobal('navigator', { storage: storageApi(false, false) });
      const storage = await import('../local/workspace.js');
      expect(await storage.requestPersistence()).toBe('not-persistent');
    });

    it('does nothing where the browser has no such API, and reads the current state without asking', async () => {
      vi.stubGlobal('navigator', {});
      let storage = await import('../local/workspace.js');
      expect(await storage.requestPersistence()).toBe('unsupported');
      expect(await storage.currentPersistence()).toBe('unsupported');
      const api = storageApi(true, false);
      vi.stubGlobal('navigator', { storage: api });
      vi.resetModules();
      storage = await import('../local/workspace.js');
      expect(await storage.currentPersistence()).toBe('persistent');
      expect(api.persist).not.toHaveBeenCalled();
    });
  });
});
