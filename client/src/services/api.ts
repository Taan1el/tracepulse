import type {
  TraceSummary,
  TraceDetail,
  ServiceMetric,
  ServiceTopology,
  W3CTraceparent,
  ApiResponse,
} from '../../../shared/types.js';

const API_BASE = `${import.meta.env.BASE_URL}api`;

export interface TraceFilters {
  service?: string;
  minDuration?: number;
  maxDuration?: number;
  hasError?: boolean;
  limit?: number;
}

export interface SimulatePayload {
  flowType?: 'checkout' | 'auth' | 'search' | 'batch';
  injectAnomaly?: boolean;
  batchCount?: number;
}

export interface TraceparentResult {
  parsed: W3CTraceparent;
  propagatedHeader: string;
  childSpanId: string;
}

export interface GeneratedContext {
  traceId: string;
  spanId: string;
  traceparent: string;
}

/**
 * Reads a JSON answer. Errors from the server are RFC 9457 problem documents served as
 * application/problem+json, which are JSON too; they still carry success and error. Anything
 * else (a proxy's HTML error page, for example) gets a plain message instead of a parse failure.
 */
async function readJson<T>(res: Response): Promise<ApiResponse<T> & { detail?: string }> {
  const type = res.headers?.get('content-type');
  if (type && !/[/+]json/i.test(type)) {
    throw new Error(`The server answered with status ${res.status} and no JSON. Try again in a moment.`);
  }
  return res.json();
}

const failure = (json: { error?: string; detail?: string }, fallback: string) => json.error || json.detail || fallback;

export async function fetchTraces(params?: TraceFilters): Promise<TraceSummary[]> {
  const query = new URLSearchParams();
  if (params?.service) query.set('service', params.service);
  if (params?.minDuration !== undefined) query.set('minDuration', String(params.minDuration));
  if (params?.maxDuration !== undefined) query.set('maxDuration', String(params.maxDuration));
  if (params?.hasError !== undefined) query.set('hasError', String(params.hasError));
  if (params?.limit !== undefined) query.set('limit', String(params.limit));

  const res = await fetch(`${API_BASE}/traces?${query.toString()}`);
  const json = await readJson<TraceSummary[]>(res);
  if (!json.success || !json.data) throw new Error(failure(json, 'Failed to fetch traces'));
  return json.data;
}

export async function fetchTraceById(id: string): Promise<TraceDetail> {
  const res = await fetch(`${API_BASE}/traces/${id}`);
  const json = await readJson<TraceDetail>(res);
  if (!json.success || !json.data) throw new Error(failure(json, 'Failed to fetch trace details'));
  return json.data;
}

export async function fetchServices(): Promise<ServiceMetric[]> {
  const res = await fetch(`${API_BASE}/services`);
  const json = await readJson<ServiceMetric[]>(res);
  if (!json.success || !json.data) throw new Error(failure(json, 'Failed to fetch services'));
  return json.data;
}

export async function fetchTopology(): Promise<ServiceTopology> {
  const res = await fetch(`${API_BASE}/services/graph`);
  const json = await readJson<ServiceTopology>(res);
  if (!json.success || !json.data) throw new Error(failure(json, 'Failed to fetch topology'));
  return json.data;
}

export async function simulateTraffic(payload: SimulatePayload): Promise<TraceDetail | TraceSummary[]> {
  const res = await fetch(`${API_BASE}/simulate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await readJson<TraceDetail | TraceSummary[]>(res);
  if (!json.success) throw new Error(failure(json, 'Simulation failed'));
  return json.data as TraceDetail | TraceSummary[];
}

export async function parseTraceparentHeader(header: string): Promise<TraceparentResult> {
  const res = await fetch(`${API_BASE}/w3c/parse?traceparent=${encodeURIComponent(header)}`);
  const json = await readJson<TraceparentResult>(res);
  if (!json.success || !json.data) throw new Error(failure(json, 'Failed to parse traceparent'));
  return json.data;
}

export async function generateW3CContext(): Promise<GeneratedContext> {
  const res = await fetch(`${API_BASE}/w3c/context`);
  const json = await readJson<GeneratedContext>(res);
  if (!json.success || !json.data) throw new Error(failure(json, 'Failed to generate context'));
  return json.data;
}
