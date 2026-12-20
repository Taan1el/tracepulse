import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchServices, fetchTraces, parseTraceparentHeader, simulateTraffic } from '../services/api.js';

function respond(status: number, body: string, type: string, headers: Record<string, string> = {}) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status, headers: { 'Content-Type': type, ...headers } })));
}

describe('REST client errors', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads a problem+json answer and shows the message the server gave', async () => {
    respond(429, JSON.stringify({
      type: 'urn:tracepulse:problem:rate-limited', title: 'Too Many Requests', status: 429,
      detail: 'Too many requests. Wait 12 seconds and try again.', success: false, error: 'Too many requests. Wait 12 seconds and try again.',
    }), 'application/problem+json; charset=utf-8', { 'Retry-After': '12' });
    await expect(fetchServices()).rejects.toThrow('Too many requests. Wait 12 seconds and try again.');
  });

  it('falls back to the problem detail when a body has no error field', async () => {
    respond(400, JSON.stringify({ title: 'Bad Request', status: 400, detail: 'Unknown query parameter; use only service.' }), 'application/problem+json');
    await expect(fetchTraces({ service: 'gateway' })).rejects.toThrow('Unknown query parameter; use only service.');
  });

  it('still reads plain JSON answers, for traffic and traceparent calls too', async () => {
    respond(400, JSON.stringify({ success: false, error: 'flowType must be checkout, auth, search, or batch' }), 'application/json');
    await expect(simulateTraffic({ flowType: 'batch' })).rejects.toThrow('flowType must be checkout');
    respond(200, JSON.stringify({ success: true, data: { parsed: {}, propagatedHeader: 'x', childSpanId: 'y' } }), 'application/json');
    await expect(parseTraceparentHeader('00-a-b-01')).resolves.toMatchObject({ propagatedHeader: 'x' });
  });

  it('explains an answer that is not JSON, such as an error page from a proxy', async () => {
    respond(502, '<html>Bad gateway</html>', 'text/html');
    await expect(fetchServices()).rejects.toThrow('The server answered with status 502 and no JSON. Try again in a moment.');
  });
});
