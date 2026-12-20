import express, { Express, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createDatabase } from './db/database.js';
import { initializeSchema } from './db/schema.js';
import { seedDatabase } from './db/seed.js';
import { TraceRepository } from './repositories/trace.repository.js';
import { TraceService } from './services/trace.service.js';
import { SimulatorService } from './services/simulator.service.js';
import { TraceController } from './controllers/trace.controller.js';
import { createApiRouter } from './routes/api.routes.js';
import { DEFAULT_RATE_LIMITS, type ServerConfig } from './config.js';
import { createLogger, requestLogger, type Logger } from './logger.js';
import { errorHandler, notFound } from './problem.js';
import { noStore, securityHeaders } from './middleware/security.js';

export interface AppContext {
  app: Express;
  db: DatabaseSync;
  logger: Logger;
  traceRepo: TraceRepository;
  traceService: TraceService;
  simulatorService: SimulatorService;
  traceController: TraceController;
  /** Flips readiness to false so /readyz answers 503 while the server drains. */
  markNotReady: () => void;
}

export type AppOptions = Partial<Pick<ServerConfig, 'trustProxy' | 'corsOrigins' | 'rateLimits'>> & { logger?: Logger };

export function createApp(dbPath?: string, shouldSeed = true, options: AppOptions = {}): AppContext {
  const logger = options.logger ?? createLogger();
  const app = express();
  let shuttingDown = false;

  app.disable('x-powered-by');
  // A hop count, never `true`: with `true` a client could choose its own address by sending X-Forwarded-For.
  if (options.trustProxy) app.set('trust proxy', options.trustProxy);

  app.use(requestLogger(logger));
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.locals.requestId = String(req.id);
    if (shuttingDown) res.setHeader('Connection', 'close');
    next();
  });
  app.use(...securityHeaders());

  const db = createDatabase(dbPath);
  initializeSchema(db);
  if (shouldSeed) {
    seedDatabase(db, logger);
  }

  // Probes: livez checks only that the process answers, readyz also that the database does.
  app.get('/livez', noStore, (_req: Request, res: Response) => {
    res.json({ status: 'alive' });
  });
  app.get('/readyz', noStore, (_req: Request, res: Response) => {
    if (shuttingDown) {
      res.status(503).json({ status: 'shutting down' });
      return;
    }
    try {
      db.prepare('SELECT 1').get();
      res.json({ status: 'ready' });
    } catch (err) {
      logger.error({ err }, 'Readiness check failed');
      res.status(503).json({ status: 'database unavailable' });
    }
  });

  // The API is called from the page the server itself serves, so cross-origin access stays off unless origins are listed.
  if (options.corsOrigins && options.corsOrigins.length > 0) {
    app.use('/api', cors({ origin: options.corsOrigins }));
  }

  const traceRepo = new TraceRepository(db);
  const traceService = new TraceService(traceRepo);
  const simulatorService = new SimulatorService(traceService);
  const traceController = new TraceController(traceService, simulatorService);

  // Mount API
  app.use('/api', noStore, createApiRouter(traceController, options.rateLimits ?? DEFAULT_RATE_LIMITS));

  // Serve client bundle in production
  const candidateDistPaths = [
    path.resolve(process.cwd(), 'client/dist'),
    path.resolve(process.cwd(), '../client/dist'),
  ];
  const clientDist = candidateDistPaths.find((p) => fs.existsSync(p));
  if (clientDist) {
    app.use(express.static(clientDist));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api')) return next();
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }
  app.use(notFound);

  // Global error handler
  app.use(errorHandler);

  return {
    app,
    db,
    logger,
    traceRepo,
    traceService,
    simulatorService,
    traceController,
    markNotReady: () => { shuttingDown = true; },
  };
}
