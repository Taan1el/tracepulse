import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppContext } from '../src/app.js';
import { MAX_ATTRIBUTES_PER_OBJECT, MAX_EVENTS_PER_SPAN, MAX_SPANS_PER_REQUEST } from '../src/controllers/ingest-request.js';
import { spanId, TRACE_ID, traceBatch } from './helpers.js';

describe('request validation', () => {
  let ctx: AppContext;
  beforeEach(() => { ctx = createApp(':memory:', false); });
  afterEach(() => { ctx.db.close(); });

  const ingest = (body: unknown) => request(ctx.app).post('/api/traces').send(body as object);
  const withSpan = (change: Record<string, unknown>) => {
    const batch = traceBatch(1);
    Object.assign(batch.spans[1], change);
    return batch;
  };

  describe('POST /api/traces', () => {
    it.each([
      ['an array body', [traceBatch(0).spans[0]]],
      ['an unknown top-level field', { ...traceBatch(0), extra: true }],
      ['no spans field', { items: [] }],
      ['an unknown span field', withSpan({ durationMs: 5 })],
      ['an unknown event field', withSpan({ events: [{ name: 'retry', timestampMs: 1010, level: 'warn' }] })],
      ['a service name over 256 characters', withSpan({ serviceName: 's'.repeat(257) })],
      ['an operation name over 1024 characters', withSpan({ name: 'n'.repeat(1025) })],
      ['an attribute value over 16384 characters', withSpan({ attributes: { big: 'x'.repeat(16385) } })],
      ['too many attributes', withSpan({ attributes: Object.fromEntries(Array.from({ length: MAX_ATTRIBUTES_PER_OBJECT + 1 }, (_, i) => [`k${i}`, i])) })],
      ['too many events', withSpan({ events: Array.from({ length: MAX_EVENTS_PER_SPAN + 1 }, () => ({ name: 'e', timestampMs: 1010 })) })],
    ])('rejects %s with a 400 and stores nothing', async (_name, body) => {
      const res = await ingest(body);
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(ctx.traceService.queryTraces()).toEqual([]);
    });

    it('rejects more spans than one request may carry before validating them', async () => {
      const spans = Array.from({ length: MAX_SPANS_PER_REQUEST + 1 }, (_, i) => ({ id: spanId(i + 1) }));
      const res = await ingest({ spans });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/at most 10,000 items/);
    });

    it('does not echo rejected field names or values', async () => {
      const res = await ingest(withSpan({ 'secret-field-name': 'secret-value' }));
      expect(res.status).toBe(400);
      expect(res.text).not.toMatch(/secret-field-name|secret-value/);
    });

    it('still accepts the documented span shape, with events and attributes', async () => {
      const body = withSpan({ statusMessage: 'ok', events: [{ name: 'cache miss', timestampMs: 1012, attributes: { key: 'a' } }] });
      expect((await ingest(body)).status).toBe(201);
    });
  });

  describe('POST /api/simulate', () => {
    it.each([{ flow: 'auth' }, { flowType: 'auth', extra: 1 }, { __proto__: null, flowType: 'auth', x: 1 }])('rejects unknown fields in %j', async (body) => {
      const res = await request(ctx.app).post('/api/simulate').send(body);
      expect(res.status).toBe(400);
      expect(ctx.traceService.queryTraces()).toEqual([]);
    });
  });

  describe('GET routes', () => {
    it.each(['/api/traces?page=2', '/api/traces?service=gateway&_=1', '/api/services?x=1', '/api/services/graph?x=1', '/api/w3c/context?x=1', '/api/w3c/parse?x=1', `/api/traces/${TRACE_ID}?x=1`])('rejects an unknown query parameter on %s', async (route) => {
      const res = await request(ctx.app).get(route);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/query parameter/);
    });

    it('rejects a service filter over 256 characters', async () => {
      expect((await request(ctx.app).get(`/api/traces?service=${'s'.repeat(257)}`)).status).toBe(400);
    });

    it.each(['abc', 'g'.repeat(32), 'a'.repeat(31), 'a'.repeat(33), '%20'])('rejects the malformed trace id %s with a 400', async (id) => {
      const res = await request(ctx.app).get(`/api/traces/${id}`);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Trace ID must be 32 hexadecimal characters');
    });

    it('finds a stored trace by its id in either letter case', async () => {
      const id = 'ab'.repeat(16);
      await ingest(traceBatch(1, id));
      expect((await request(ctx.app).get(`/api/traces/${id}`)).status).toBe(200);
      expect((await request(ctx.app).get(`/api/traces/${id.toUpperCase()}`)).status).toBe(200);
    });

    it('rejects a traceparent over 512 characters or given twice', async () => {
      expect((await request(ctx.app).get(`/api/w3c/parse?traceparent=${'0'.repeat(513)}`)).status).toBe(400);
      expect((await request(ctx.app).get('/api/w3c/parse?traceparent=a&traceparent=b')).status).toBe(400);
    });
  });
});
