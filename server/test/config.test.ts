import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('server configuration', () => {
  it('uses safe defaults', () => {
    expect(loadConfig({})).toEqual({ port: 4000, trustProxy: false, corsOrigins: [], rateLimits: { ingest: 60, simulate: 30, api: 300 } });
  });

  it('reads the proxy setting as a hop count and never as true', () => {
    expect(loadConfig({ TRUST_PROXY: '1' }).trustProxy).toBe(1);
    expect(loadConfig({ TRUST_PROXY: '2' }).trustProxy).toBe(2);
    for (const value of ['true', 'yes', '0', '-1', '1.5', '11', '', 'loopback', '10.0.0.0/8']) {
      expect(loadConfig({ TRUST_PROXY: value }).trustProxy).toBe(false);
    }
  });

  it('accepts only exact http and https origins for CORS', () => {
    const origins = loadConfig({ CORS_ORIGINS: 'https://a.example.test, http://localhost:5173, *, null, https://b.example.test/path, ftp://c.test, not a url' }).corsOrigins;
    expect(origins).toEqual(['https://a.example.test', 'http://localhost:5173']);
  });

  it('falls back to the defaults for invalid numbers', () => {
    expect(loadConfig({ PORT: '99999', INGEST_RATE_LIMIT: '0', SIMULATE_RATE_LIMIT: 'many', API_RATE_LIMIT: '-5' })).toMatchObject({ port: 4000, rateLimits: { ingest: 60, simulate: 30, api: 300 } });
    expect(loadConfig({ PORT: '8080', INGEST_RATE_LIMIT: '120', SIMULATE_RATE_LIMIT: '5', API_RATE_LIMIT: '1000' })).toMatchObject({ port: 8080, rateLimits: { ingest: 120, simulate: 5, api: 1000 } });
  });
});
