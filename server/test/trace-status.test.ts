import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppContext } from '../src/app.js';
import { buildTraceFromInput } from '../../shared/trace-builder.js';

const TRACE_ID = 'c'.repeat(32);

function span(id: string, parent: string | null, start: number, attributes: Record<string, string | number | boolean>) {
  return {
    id: id.repeat(16), traceId: TRACE_ID, parentSpanId: parent ? parent.repeat(16) : null,
    serviceName: parent ? 'backend' : 'gateway', name: parent ? 'handle' : 'GET /orders', kind: 'SERVER',
    startTimeMs: start, endTimeMs: start + 20, statusCode: 'OK', attributes,
  };
}

describe('trace HTTP status', () => {
  let ctx: AppContext;
  beforeEach(() => { ctx = createApp(':memory:', false); });
  afterEach(() => { ctx.db.close(); });

  it('comes from the root span even when a later span reports another status', () => {
    const detail = buildTraceFromInput([
      span('1', null, 1000, { 'http.status_code': 200 }),
      span('2', '1', 1005, { 'http.status_code': 503 }),
      span('3', '1', 1010, { 'http.status_code': 404 }),
    ]);
    expect(detail.summary.httpStatus).toBe(200);
  });

  it('does not depend on the order the spans arrive in', () => {
    const detail = buildTraceFromInput([
      span('2', '1', 1005, { 'http.status_code': 503 }),
      span('1', null, 1000, { 'http.status_code': 200 }),
    ]);
    expect(detail.summary.httpStatus).toBe(200);
  });

  it('prefers the current semantic convention name on the root span', () => {
    const detail = buildTraceFromInput([
      span('1', null, 1000, { 'http.status_code': 200, 'http.response.status_code': 201 }),
    ]);
    expect(detail.summary.httpStatus).toBe(201);
  });

  it('falls back to the earliest span that has a status when the root has none', () => {
    const detail = buildTraceFromInput([
      span('1', null, 1000, {}),
      span('2', '1', 1005, { 'http.status_code': 202 }),
      span('3', '1', 1010, { 'http.status_code': 500 }),
    ]);
    expect(detail.summary.httpStatus).toBe(202);
  });

  it('is null when no span carries a status', () => {
    expect(buildTraceFromInput([span('1', null, 1000, {})]).summary.httpStatus).toBeNull();
  });

  it('is stored and listed from the root span for a trace posted to the API', async () => {
    const res = await request(ctx.app).post('/api/traces').send({ spans: [
      span('1', null, 1000, { 'http.status_code': 200 }),
      span('2', '1', 1005, { 'http.status_code': 503 }),
    ] });
    expect(res.status).toBe(201);
    const listed = await request(ctx.app).get('/api/traces');
    expect(listed.body.data[0].httpStatus).toBe(200);
  });
});
