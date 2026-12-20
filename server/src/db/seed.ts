import { DatabaseSync } from 'node:sqlite';
import { TraceRepository } from '../repositories/trace.repository.js';
import { TraceService } from '../services/trace.service.js';
import { SimulatorService } from '../services/simulator.service.js';
import type { Logger } from '../logger.js';

export function seedDatabase(db: DatabaseSync, logger?: Logger): void {
  const countRow = db.prepare('SELECT COUNT(*) as count FROM traces').get() as { count: number };
  if (countRow && countRow.count > 0) {
    return; // Already seeded
  }

  logger?.info('Seeding initial sample traces');
  const traceRepo = new TraceRepository(db);
  const traceService = new TraceService(traceRepo);
  const simulator = new SimulatorService(traceService);

  // Generate a diverse batch of 15 traces
  simulator.simulateBatch(15);
  logger?.info({ traces: 15 }, 'Seeded sample traces');
}
