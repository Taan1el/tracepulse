import { Router } from 'express';
import { TraceController } from '../controllers/trace.controller.js';
import { TRACE_QUERY_PARAMETERS } from '../controllers/trace-query.js';
import { ingestJson, limiter, requireJson, smallJson } from '../middleware/limits.js';
import { allowQuery } from '../middleware/query.js';
import type { RateLimits } from '../config.js';

export function createApiRouter(controller: TraceController, limits: RateLimits): Router {
  const router = Router();

  // System & Health
  router.get('/health', controller.health);

  // Everything below counts against the general limit. Ingest and simulate have their own, set before the body is read.
  router.post('/traces', limiter(limits.ingest, 'trace uploads'), requireJson, ingestJson, controller.ingest);
  router.post('/simulate', limiter(limits.simulate, 'simulation requests'), requireJson, smallJson, controller.simulate);

  // Other requests carry no body worth reading, so a small one is the most they may send.
  router.use(smallJson);
  router.use(limiter(limits.api, 'requests'));

  // Traces & Spans
  router.get('/traces', allowQuery(TRACE_QUERY_PARAMETERS), controller.queryTraces);
  router.get('/traces/:id', allowQuery([]), controller.getTraceById);

  // Services & APM Metrics
  router.get('/services', allowQuery([]), controller.getServices);
  router.get('/services/graph', allowQuery([]), controller.getServiceTopology);

  // W3C TraceContext Tooling
  router.get('/w3c/parse', allowQuery(['traceparent']), controller.parseTraceparentHeader);
  router.get('/w3c/context', allowQuery([]), controller.generateContext);

  return router;
}
