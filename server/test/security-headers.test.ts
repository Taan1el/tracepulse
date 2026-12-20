import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import path from 'node:path';
import { createApp, type AppContext } from '../src/app.js';
import { CONTENT_SECURITY_POLICY, PERMISSIONS_POLICY } from '../src/middleware/security.js';

describe('response headers', () => {
  let ctx: AppContext;
  beforeEach(() => { ctx = createApp(':memory:', false); });
  afterEach(() => { ctx.db.close(); });

  it.each(['/api/health', '/api/services', '/livez', '/readyz', '/api/missing', '/'])('sets the security headers on %s', async (route) => {
    const res = await request(ctx.app).get(route);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['strict-transport-security']).toMatch(/max-age=\d+/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(res.headers['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
    expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(res.headers['content-security-policy']).toContain("object-src 'none'");
  });

  it.each(['/api/health', '/api/services', '/api/missing', '/livez', '/readyz'])('marks %s as not cacheable', async (route) => {
    expect((await request(ctx.app).get(route)).headers['cache-control']).toBe('no-store');
  });

  it('uses the same policy as the GitHub Pages build, without scripts or styles from other places', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../../client/localBuild.ts'), 'utf8');
    const pages = /LOCAL_CSP = "([^"]+)"/.exec(source)![1];
    const pagesDirectives = Object.fromEntries(pages.split(';').map((part) => {
      const [name, ...values] = part.trim().split(/\s+/);
      return [name, values];
    }));
    for (const [name, values] of Object.entries(pagesDirectives)) {
      expect(CONTENT_SECURITY_POLICY[name as keyof typeof CONTENT_SECURITY_POLICY]).toEqual(values);
    }
    expect(JSON.stringify(CONTENT_SECURITY_POLICY)).not.toMatch(/unsafe-eval|https?:|\*/);
    expect(CONTENT_SECURITY_POLICY['script-src']).toEqual(["'self'"]);
    expect(PERMISSIONS_POLICY).toContain('camera=()');
  });
});

describe('cross-origin access', () => {
  const ORIGIN = 'https://dashboard.example.test';
  let ctx: AppContext | undefined;
  afterEach(() => { ctx?.db.close(); ctx = undefined; });

  it('is off by default: no origin is reflected, with or without a preflight', async () => {
    ctx = createApp(':memory:', false);
    for (const origin of [ORIGIN, 'null', 'https://evil.test']) {
      const res = await request(ctx.app).get('/api/health').set('Origin', origin);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    }
    const preflight = await request(ctx.app).options('/api/traces').set('Origin', ORIGIN).set('Access-Control-Request-Method', 'POST');
    expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows only the origins listed, never a reflected or null origin', async () => {
    ctx = createApp(':memory:', false, { corsOrigins: [ORIGIN] });
    expect((await request(ctx.app).get('/api/health').set('Origin', ORIGIN)).headers['access-control-allow-origin']).toBe(ORIGIN);
    for (const origin of ['https://evil.test', 'null', `${ORIGIN}.evil.test`]) {
      expect((await request(ctx.app).get('/api/health').set('Origin', origin)).headers['access-control-allow-origin']).toBeUndefined();
    }
  });
});
