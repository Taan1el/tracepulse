import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp, type AppContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';

describe('rate limits', () => {
  let ctx: AppContext | undefined;
  afterEach(() => { ctx?.db.close(); ctx = undefined; vi.restoreAllMocks(); });

  it('stops ingest after the limit with a 429 problem and a Retry-After', async () => {
    ctx = createApp(':memory:', false, { rateLimits: { ingest: 3, simulate: 30, api: 300 } });
    for (let i = 0; i < 3; i += 1) expect((await request(ctx.app).post('/api/traces').send({ spans: [] })).status).toBe(400);
    const res = await request(ctx.app).post('/api/traces').send({ spans: [] });
    expect(res.status).toBe(429);
    expect(res.type).toBe('application/problem+json');
    expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(res.body).toMatchObject({ success: false, status: 429, title: 'Too Many Requests' });
    expect(res.body.error).toMatch(/^Too many trace uploads\. Wait \d+ seconds? and try again\.$/);
    expect(res.body.instance).toMatch(/^urn:tracepulse:request:/);
  });

  it('limits simulate separately from ingest and reads', async () => {
    ctx = createApp(':memory:', false, { rateLimits: { ingest: 60, simulate: 2, api: 300 } });
    expect((await request(ctx.app).post('/api/simulate').send({})).status).toBe(200);
    expect((await request(ctx.app).post('/api/simulate').send({})).status).toBe(200);
    const limited = await request(ctx.app).post('/api/simulate').send({});
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
    expect((await request(ctx.app).get('/api/services')).status).toBe(200);
    expect((await request(ctx.app).post('/api/traces').send({ spans: [] })).status).toBe(400);
  });

  it('limits the metrics and search routes, but not the health probes', async () => {
    ctx = createApp(':memory:', false, { rateLimits: { ingest: 60, simulate: 30, api: 2 } });
    expect((await request(ctx.app).get('/api/services')).status).toBe(200);
    expect((await request(ctx.app).get('/api/services/graph')).status).toBe(200);
    expect((await request(ctx.app).get('/api/services')).status).toBe(429);
    expect((await request(ctx.app).get('/api/traces')).status).toBe(429);
    for (let i = 0; i < 5; i += 1) {
      expect((await request(ctx.app).get('/livez')).status).toBe(200);
      expect((await request(ctx.app).get('/api/health')).status).toBe(200);
    }
  });

  it('rejects a rate-limited request before reading its body', async () => {
    ctx = createApp(':memory:', false, { rateLimits: { ingest: 1, simulate: 30, api: 300 } });
    await request(ctx.app).post('/api/traces').send({ spans: [] });
    const res = await request(ctx.app).post('/api/traces').set('Content-Type', 'application/json').send('{ not json');
    expect(res.status).toBe(429);
  });

  describe('client address', () => {
    const post = (app: AppContext['app'], address: string) => request(app).post('/api/traces').set('X-Forwarded-For', address).send({ spans: [] });

    it('ignores X-Forwarded-For unless a proxy hop count is configured', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined); // the limiter warns about the header it ignores
      ctx = createApp(':memory:', false, { rateLimits: { ingest: 2, simulate: 30, api: 300 } });
      await post(ctx.app, '203.0.113.1');
      await post(ctx.app, '203.0.113.2');
      expect((await post(ctx.app, '203.0.113.3')).status).toBe(429);
    });

    it('counts each client behind a configured proxy separately', async () => {
      ctx = createApp(':memory:', false, { trustProxy: 1, rateLimits: { ingest: 1, simulate: 30, api: 300 } });
      expect((await post(ctx.app, '203.0.113.1')).status).toBe(400);
      expect((await post(ctx.app, '203.0.113.1')).status).toBe(429);
      expect((await post(ctx.app, '203.0.113.2')).status).toBe(400);
    });
  });

  it('has defaults that leave room for normal use', () => {
    expect(loadConfig({}).rateLimits).toEqual({ ingest: 60, simulate: 30, api: 300 });
  });
});
