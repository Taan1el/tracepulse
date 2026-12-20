import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { createShutdown, registerShutdown } from './lifecycle.js';

const config = loadConfig(process.env);
const logger = createLogger();

const ctx = createApp(undefined, true, { ...config, logger });

const server = ctx.app.listen(config.port, () => {
  logger.info({
    port: config.port,
    nodeEnv: process.env.NODE_ENV ?? 'development',
    trustProxy: config.trustProxy,
    corsOrigins: config.corsOrigins.length,
    rateLimits: config.rateLimits,
  }, 'TracePulse is listening');
});

server.on('error', (err) => {
  logger.error({ err, port: config.port }, 'Server failed to start');
  process.exit(1);
});

registerShutdown(createShutdown({
  server,
  logger,
  markNotReady: ctx.markNotReady,
  closeResources: () => ctx.db.close(),
}));
