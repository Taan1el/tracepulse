import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp, type AppContext } from '../src/app.js';
import { createLogger } from '../src/logger.js';

describe('error responses', () => {
  let ctx: AppContext;
  beforeEach(() => { ctx = createApp(':memory:', false); });
  afterEach(() => { ctx.db.close(); vi.restoreAllMocks(); });

  it('describe a bad request as problem+json and keep the earlier success and error fields', async () => {
    const res = await request(ctx.app).post('/api/traces').send({ spans: 'nope' });
    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body).toEqual({
      type: 'urn:tracepulse:problem:invalid-request',
      title: 'Bad Request',
      status: 400,
      detail: expect.any(String),
      instance: expect.stringMatching(/^urn:tracepulse:request:/),
      success: false,
      error: expect.any(String),
    });
    expect(res.body.detail).toBe(res.body.error);
  });

  it('name the request in instance, matching the X-Request-Id header', async () => {
    const res = await request(ctx.app).get('/api/traces?limit=0').set('X-Request-Id', 'client-req-42');
    expect(res.headers['x-request-id']).toBe('client-req-42');
    expect(res.body.instance).toBe('urn:tracepulse:request:client-req-42');
  });

  it('replace a malformed request id instead of echoing it', async () => {
    const res = await request(ctx.app).get('/api/health').set('X-Request-Id', 'bad id with spaces <script>');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('cover unknown API routes', async () => {
    for (const route of ['/api/nope', '/api/traces/1/2/3']) {
      const res = await request(ctx.app).get(route);
      expect(res.status).toBe(404);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(res.body).toMatchObject({ status: 404, title: 'Not Found', success: false });
      expect(res.text).not.toMatch(/Cannot GET|<html/i);
    }
  });

  it('hide the cause of a forced 500: no stack, SQL or file path', async () => {
    const logger = createLogger({ level: 'silent' });
    vi.spyOn(logger, 'error');
    const quiet = createApp(':memory:', false, { logger });
    vi.spyOn(quiet.traceRepo, 'getServiceMetrics').mockImplementation(() => {
      throw Object.assign(new Error('SQLITE_ERROR: no such table: spans at C:\\secret\\tracepulse.db'), { stack: 'Error: boom\n    at C:\\secret\\file.ts:1:1' });
    });
    const res = await request(quiet.app).get('/api/services');
    quiet.db.close();
    expect(res.status).toBe(500);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body).toMatchObject({ status: 500, title: 'Internal Server Error', success: false, error: 'Failed to retrieve services', detail: 'Failed to retrieve services' });
    expect(res.text).not.toMatch(/SQLITE|secret|stack|at C:|\.ts|no such table/i);
  });

  it('answer a path that cannot be decoded with a generic 400', async () => {
    const res = await request(ctx.app).get('/api/traces/%E0%A4%A');
    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.text).not.toMatch(/decode|URIError|node_modules|\.js/i);
  });
});
