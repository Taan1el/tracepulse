import type { Server } from 'node:http';
import type { Logger } from './logger.js';

export interface ShutdownOptions {
  server: Pick<Server, 'close' | 'closeIdleConnections' | 'closeAllConnections'>;
  /** Called first, so /readyz starts answering 503 and the load balancer stops sending traffic. */
  markNotReady: () => void;
  /** Closes the database once no request is still running. */
  closeResources: () => void;
  logger: Logger;
  timeoutMs?: number;
  exit?: (code: number) => void;
}

export const SHUTDOWN_TIMEOUT_MS = 10_000;

/** Returns a shutdown function that runs once, however many signals arrive. */
export function createShutdown(options: ShutdownOptions): (signal: string) => Promise<void> {
  const { server, markNotReady, closeResources, logger } = options;
  const timeoutMs = options.timeoutMs ?? SHUTDOWN_TIMEOUT_MS;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  let running: Promise<void> | undefined;

  return (signal: string) => {
    running ??= new Promise<void>((resolve) => {
      logger.info({ signal }, 'Shutting down');
      markNotReady();

      const timer = setTimeout(() => {
        logger.error({ timeoutMs }, 'Shutdown timed out, closing open connections');
        server.closeAllConnections();
        exit(1);
        resolve();
      }, timeoutMs);
      timer.unref?.();

      server.close((error) => {
        clearTimeout(timer);
        let code = 0;
        if (error) {
          logger.error({ err: error }, 'Server did not close cleanly');
          code = 1;
        }
        try {
          closeResources();
        } catch (closeError) {
          logger.error({ err: closeError }, 'Database did not close cleanly');
          code = 1;
        }
        logger.info({ code }, 'Shutdown complete');
        exit(code);
        resolve();
      });
      // Idle keep-alive sockets would hold close() open until they time out.
      server.closeIdleConnections();
    });
    return running;
  };
}

export function registerShutdown(shutdown: (signal: string) => Promise<void>, target: Pick<NodeJS.Process, 'on'> = process): void {
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    target.on(signal, () => { void shutdown(signal); });
  }
}
