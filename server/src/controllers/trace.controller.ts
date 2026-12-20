import { Request, Response } from 'express';
import { TraceService } from '../services/trace.service.js';
import { SpanInputError } from '../../../shared/span-input.js';
import { SimulatorService } from '../services/simulator.service.js';
import { parseTraceQuery, TraceQueryError } from './trace-query.js';
import { parseSimulationRequest, SimulationRequestError } from './simulation-request.js';
import { IngestRequestError, parseIngestRequest } from './ingest-request.js';
import { sendProblem } from '../problem.js';
import { parseTraceparent, formatTraceparent, generateTraceId, generateSpanId } from '../../../shared/traceparent.js';

const TRACE_ID = /^[0-9a-fA-F]{32}$/;
const MAX_TRACEPARENT_LENGTH = 512;

export class TraceController {
  constructor(
    private traceService: TraceService,
    private simulatorService: SimulatorService
  ) {}

  // Log the cause server-side and send a fixed message, so internals never reach the client.
  private fail(req: Request, res: Response, message: string, err: unknown): void {
    req.log?.error({ err }, message);
    sendProblem(res, 500, message);
  }

  health = (_req: Request, res: Response): void => {
    res.json({
      status: 'healthy',
      service: 'tracepulse-engine',
      timestamp: new Date().toISOString(),
    });
  };

  ingest = (req: Request, res: Response): void => {
    try {
      const result = this.traceService.ingestSpans(parseIngestRequest(req.body));
      res.status(201).json({ success: true, data: result });
    } catch (err: unknown) {
      if (err instanceof SpanInputError || err instanceof IngestRequestError) {
        sendProblem(res, 400, err.message);
        return;
      }
      this.fail(req, res, 'Ingestion failed', err);
    }
  };

  queryTraces = (req: Request, res: Response): void => {
    try {
      const traces = this.traceService.queryTraces(parseTraceQuery(req.query));

      res.json({ success: true, data: traces });
    } catch (err: unknown) {
      if (err instanceof TraceQueryError) {
        sendProblem(res, 400, err.message);
        return;
      }
      this.fail(req, res, 'Query failed', err);
    }
  };

  getTraceById = (req: Request, res: Response): void => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      if (!TRACE_ID.test(id)) {
        sendProblem(res, 400, 'Trace ID must be 32 hexadecimal characters');
        return;
      }
      const trace = this.traceService.getTraceById(id.toLowerCase());

      if (!trace) {
        sendProblem(res, 404, `Trace not found: ${id}`);
        return;
      }

      res.json({ success: true, data: trace });
    } catch (err: unknown) {
      this.fail(req, res, 'Failed to retrieve trace', err);
    }
  };

  getServices = (req: Request, res: Response): void => {
    try {
      const metrics = this.traceService.getServiceMetrics();
      res.json({ success: true, data: metrics });
    } catch (err: unknown) {
      this.fail(req, res, 'Failed to retrieve services', err);
    }
  };

  getServiceTopology = (req: Request, res: Response): void => {
    try {
      const topology = this.traceService.getServiceTopology();
      res.json({ success: true, data: topology });
    } catch (err: unknown) {
      this.fail(req, res, 'Failed to retrieve topology', err);
    }
  };

  simulate = (req: Request, res: Response): void => {
    try {
      const { flowType, injectAnomaly, batchCount } = parseSimulationRequest(req.body);

      if (flowType === 'batch' || (batchCount && batchCount > 1)) {
        const count = batchCount ?? 5;
        const traces = this.simulatorService.simulateBatch(count);
        res.json({ success: true, count: traces.length, data: traces.map((t) => t.summary) });
      } else {
        const trace = this.simulatorService.simulateFlow(flowType, injectAnomaly);
        res.json({ success: true, data: trace });
      }
    } catch (err: unknown) {
      if (err instanceof SimulationRequestError) {
        sendProblem(res, 400, err.message);
        return;
      }
      this.fail(req, res, 'Simulation failed', err);
    }
  };

  parseTraceparentHeader = (req: Request, res: Response): void => {
    try {
      const header = req.headers['traceparent'] ?? req.query.traceparent;
      if (header === undefined || header === '') {
        sendProblem(res, 400, 'Missing traceparent header or query parameter');
        return;
      }
      if (typeof header !== 'string' || header.length > MAX_TRACEPARENT_LENGTH) {
        sendProblem(res, 400, `The traceparent value must be a single string of at most ${MAX_TRACEPARENT_LENGTH} characters`);
        return;
      }

      const parsed = parseTraceparent(header);
      if (!parsed) {
        sendProblem(res, 400, 'Invalid W3C traceparent header format');
        return;
      }

      // Generate next child span context for propagation demo
      const childSpanId = generateSpanId();
      const propagatedHeader = formatTraceparent({
        ...parsed,
        parentSpanId: childSpanId,
      });

      res.json({
        success: true,
        data: {
          parsed,
          propagatedHeader,
          childSpanId,
        },
      });
    } catch (err: unknown) {
      this.fail(req, res, 'Failed to parse traceparent', err);
    }
  };

  generateContext = (_req: Request, res: Response): void => {
    const traceId = generateTraceId();
    const spanId = generateSpanId();
    const traceparent = formatTraceparent({
      version: '00',
      traceId,
      parentSpanId: spanId,
      traceFlags: '01',
    });

    res.json({
      success: true,
      data: {
        traceId,
        spanId,
        traceparent,
      },
    });
  };
}
