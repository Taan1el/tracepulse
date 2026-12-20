import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createShutdown, registerShutdown } from '../src/lifecycle.js';
import { createLogger } from '../src/logger.js';

function fakeServer() {
  const calls: string[] = [];
  let finish: ((error?: Error) => void) | undefined;
  return {
    calls,
    finish: (error?: Error) => finish?.(error),
    server: {
      close: vi.fn((callback?: (error?: Error) => void) => { calls.push('close'); finish = callback; return undefined as never; }),
      closeIdleConnections: vi.fn(() => { calls.push('closeIdle'); }),
      closeAllConnections: vi.fn(() => { calls.push('closeAll'); }),
    },
  };
}

describe('graceful shutdown', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function setup(overrides: { closeResources?: () => void } = {}) {
    const fake = fakeServer();
    const order: string[] = [];
    const exit = vi.fn();
    const shutdown = createShutdown({
      server: fake.server,
      markNotReady: () => order.push('notReady'),
      closeResources: overrides.closeResources ?? (() => { order.push('db'); }),
      logger: createLogger({ level: 'silent' }),
      exit,
    });
    return { fake, order, exit, shutdown };
  }

  it('fails readiness, stops accepting, drops idle connections, then closes the database and exits cleanly', async () => {
    const { fake, order, exit, shutdown } = setup();
    const done = shutdown('SIGTERM');
    expect(order).toEqual(['notReady']);
    expect(fake.calls).toEqual(['close', 'closeIdle']);
    expect(exit).not.toHaveBeenCalled();
    fake.finish();
    await done;
    expect(order).toEqual(['notReady', 'db']);
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });

  it('runs once however many signals arrive', async () => {
    const { fake, order, exit, shutdown } = setup();
    const first = shutdown('SIGTERM');
    const second = shutdown('SIGINT');
    expect(second).toBe(first);
    fake.finish();
    await first;
    expect(order).toEqual(['notReady', 'db']);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('forces the connections shut and exits with 1 after ten seconds', async () => {
    const { fake, exit, shutdown } = setup();
    const done = shutdown('SIGTERM');
    await vi.advanceTimersByTimeAsync(9_999);
    expect(exit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(fake.server.closeAllConnections).toHaveBeenCalled();
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('exits with 1 when the database does not close, and still exits', async () => {
    const { fake, exit, shutdown } = setup({ closeResources: () => { throw new Error('locked'); } });
    const done = shutdown('SIGINT');
    fake.finish();
    await done;
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('registers both termination signals', () => {
    const handlers = new Map<string, () => void>();
    const shutdown = vi.fn(async () => undefined);
    registerShutdown(shutdown, { on: ((signal: string, handler: () => void) => { handlers.set(signal, handler); return process; }) as never });
    expect([...handlers.keys()].sort()).toEqual(['SIGINT', 'SIGTERM']);
    handlers.get('SIGTERM')!();
    expect(shutdown).toHaveBeenCalledWith('SIGTERM');
  });
});
