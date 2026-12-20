import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import path from 'node:path';
import { Writable } from 'node:stream';
import { createApp, type AppContext } from '../src/app.js';
import { createLogger, requestId } from '../src/logger.js';

function capture() {
  const lines: string[] = [];
  const stream = new Writable({ write(chunk, _encoding, done) { lines.push(...String(chunk).split('\n').filter(Boolean)); done(); } });
  return { stream, lines, records: () => lines.map((line) => JSON.parse(line) as Record<string, any>) };
}

describe('logging', () => {
  let ctx: AppContext;
  let log: ReturnType<typeof capture>;
  beforeEach(() => {
    log = capture();
    ctx = createApp(':memory:', false, { logger: createLogger({ level: 'info', stream: log.stream }) });
  });
  afterEach(() => { ctx.db.close(); vi.restoreAllMocks(); });

  it('writes one JSON line per request with the request id, status and path', async () => {
    await request(ctx.app).get('/api/services').set('X-Request-Id', 'abc-123');
    const entry = log.records().find((record) => record.req?.id === 'abc-123');
    expect(entry).toMatchObject({ level: 30, service: 'tracepulse', msg: 'GET /api/services 200', req: { id: 'abc-123', method: 'GET', path: '/api/services' }, res: { statusCode: 200 } });
    expect(typeof entry!.time).toBe('string');
  });

  it('logs rejected requests as warnings and leaves out headers and query strings', async () => {
    await request(ctx.app).get('/api/traces?limit=0&token=do-not-log').set('Authorization', 'Bearer do-not-log').set('Cookie', 'sid=do-not-log');
    expect(log.lines.join('\n')).not.toContain('do-not-log');
    expect(log.records().find((record) => record.res?.statusCode === 400)).toMatchObject({ level: 40 });
  });

  it('logs a rate-limit denial with the request id', async () => {
    const limited = createApp(':memory:', false, { logger: createLogger({ level: 'info', stream: log.stream }), rateLimits: { ingest: 1, simulate: 30, api: 300 } });
    await request(limited.app).post('/api/traces').send({ spans: [] });
    await request(limited.app).post('/api/traces').set('X-Request-Id', 'deny-1').send({ spans: [] });
    limited.db.close();
    expect(log.records().find((record) => record.msg === 'Rate limit reached')).toMatchObject({ level: 40, req: { id: 'deny-1' } });
  });

  it('logs the cause of a 500 with the request, while the response stays generic', async () => {
    vi.spyOn(ctx.traceRepo, 'getServiceMetrics').mockImplementation(() => { throw new Error('disk exploded at /secret/path'); });
    const res = await request(ctx.app).get('/api/services').set('X-Request-Id', 'fail-1');
    expect(res.text).not.toContain('secret');
    const entry = log.records().find((record) => record.level === 50 && record.err);
    expect(entry).toMatchObject({ msg: 'Failed to retrieve services', req: { id: 'fail-1' }, err: { message: 'disk exploded at /secret/path' } });
  });

  it('redacts credentials, cookies and secrets wherever they appear in a log object', () => {
    const direct = capture();
    createLogger({ level: 'info', stream: direct.stream }).info({
      req: { headers: { authorization: 'Bearer abc', cookie: 'sid=abc', accept: 'json' } },
      res: { headers: { 'set-cookie': 'sid=abc' } },
      password: 'hunter2', token: 't0ken', user: { password: 'hunter2', apiKey: 'k3y', secret: 's3cret', name: 'ok' },
    }, 'check');
    const text = direct.lines.join('');
    for (const secret of ['Bearer abc', 'sid=abc', 'hunter2', 't0ken', 'k3y', 's3cret']) expect(text).not.toContain(secret);
    expect(direct.records()[0]).toMatchObject({ req: { headers: { accept: 'json' } }, user: { name: 'ok' } });
  });

  it('accepts a well-formed request id and replaces anything else', () => {
    expect(requestId('trace-9:abc.def_1')).toBe('trace-9:abc.def_1');
    for (const bad of [undefined, '', 'has space', 'line\nbreak', 'x'.repeat(129), ['a', 'b'], '<b>']) {
      expect(requestId(bad as string)).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  it('is silent under test unless a level is set', () => {
    expect(createLogger().level).toBe('silent');
    expect(createLogger({ level: 'debug' }).level).toBe('debug');
  });

  it('does not use console in server source', () => {
    const root = path.resolve(__dirname, '../src');
    const files = (fs.readdirSync(root, { recursive: true }) as string[]).filter((file) => file.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(10);
    const offenders = files.filter((file) => /\bconsole\./.test(fs.readFileSync(path.join(root, file), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
