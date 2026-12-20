import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp, type AppContext } from '../src/app.js';
import { traceBatch } from './helpers.js';

describe('request body limits and content types', () => {
  let ctx: AppContext;
  beforeEach(() => { ctx = createApp(':memory:', false); });
  afterEach(() => { ctx.db.close(); vi.restoreAllMocks(); });

  it('accepts a real trace batch of several megabytes on the ingest route', async () => {
    const body = JSON.stringify(traceBatch(4500));
    expect(body.length).toBeGreaterThan(2.5 * 1024 * 1024);
    expect(body.length).toBeLessThan(4 * 1024 * 1024);
    const res = await request(ctx.app).post('/api/traces').set('Content-Type', 'application/json').send(body);
    expect(res.status).toBe(201);
    expect(res.body.data.summary.spanCount).toBe(4501);
  });

  it('answers 413 above 4 MB on the ingest route', async () => {
    const res = await request(ctx.app).post('/api/traces').set('Content-Type', 'application/json').send(JSON.stringify({ spans: [], padding: 'x'.repeat(4 * 1024 * 1024) }));
    expect(res.status).toBe(413);
    expect(res.type).toBe('application/problem+json');
    expect(res.body.error).toBe('JSON body exceeds the 4 MB limit');
  });

  it('keeps every other route to a few kilobytes', async () => {
    const big = JSON.stringify({ flowType: 'checkout', padding: 'x'.repeat(20 * 1024) });
    const simulate = await request(ctx.app).post('/api/simulate').set('Content-Type', 'application/json').send(big);
    expect(simulate.status).toBe(413);
    expect(simulate.body.error).toBe('JSON body exceeds the 16 KB limit');
    const read = await request(ctx.app).get('/api/services').set('Content-Type', 'application/json').send(big);
    expect(read.status).toBe(413);
  });

  it.each(['/api/traces', '/api/simulate'])('answers 415 for a non-JSON body on %s', async (route) => {
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'application/xml']) {
      const res = await request(ctx.app).post(route).set('Content-Type', type).send('spans=1');
      expect(res.status).toBe(415);
      expect(res.type).toBe('application/problem+json');
      expect(res.body).toMatchObject({ success: false, status: 415, error: 'Content-Type must be application/json' });
    }
    expect(ctx.traceService.queryTraces()).toEqual([]);
  });

  it('still takes a simulate request with no body at all', async () => {
    const res = await request(ctx.app).post('/api/simulate');
    expect(res.status).toBe(200);
  });
});
