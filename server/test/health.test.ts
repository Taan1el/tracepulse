import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppContext } from '../src/app.js';

describe('health endpoints', () => {
  let ctx: AppContext;
  beforeEach(() => { ctx = createApp(':memory:', false); });
  afterEach(() => { try { ctx.db.close(); } catch { /* already closed by the test */ } });

  it('keeps the existing /api/health route', async () => {
    const res = await request(ctx.app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'healthy', service: 'tracepulse-engine' });
  });

  it('answers /livez without touching the database', async () => {
    ctx.db.close();
    const res = await request(ctx.app).get('/livez');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'alive' });
  });

  it('answers /readyz after pinging the database', async () => {
    const res = await request(ctx.app).get('/readyz');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ready' });
  });

  it('answers /readyz with 503 when the database cannot be reached', async () => {
    ctx.db.close();
    const res = await request(ctx.app).get('/readyz');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'database unavailable' });
  });

  it('answers /readyz with 503 once shutdown has started, while /livez stays up, and asks clients to close their connections', async () => {
    ctx.markNotReady();
    const ready = await request(ctx.app).get('/readyz');
    expect(ready.status).toBe(503);
    expect(ready.body).toEqual({ status: 'shutting down' });
    expect(ready.headers.connection).toBe('close');
    expect((await request(ctx.app).get('/livez')).status).toBe(200);
  });
});
