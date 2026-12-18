import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppContext } from '../src/app.js';

const root = () => ({
  id: 'a'.repeat(16), traceId: 'a'.repeat(32), serviceName: 'gateway',
  name: 'request', kind: 'SERVER', statusCode: 'OK',
  startTimeMs: 1000, endTimeMs: 1100, attributes: {},
});
const child = () => ({
  ...root(), id: 'b'.repeat(16), parentSpanId: root().id,
  serviceName: 'retired-worker', statusCode: 'ERROR',
});

describe('Atomic trace replacement', () => {
  let ctx: AppContext;
  beforeEach(() => {
    ctx = createApp(':memory:', false);
    ctx.traceService.ingestSpans([root(), child()]);
  });
  afterEach(() => ctx.db.close());

  it.each([root().id, 'c'.repeat(16)])('replaces the complete span set with root %s', async (id) => {
    const spans = [{ ...root(), id, name: 'replacement', endTimeMs: 1050 }];
    const response = await request(ctx.app).post('/api/traces').send({ spans }).expect(201);
    const stored = ctx.traceService.getTraceById(root().traceId)!;
    expect(stored.rawSpans.map((span) => span.id)).toEqual([id]);
    expect(stored.summary.spanCount).toBe(stored.rawSpans.length);
    expect(stored.summary).toEqual(response.body.data.summary);
    expect(stored.rootSpan.name).toBe('replacement');
    expect(stored.rootSpan.children).toEqual([]);
    expect(ctx.traceRepo.getServiceMetrics()).toEqual([
      expect.objectContaining({ serviceName: 'gateway', requestCount: 1, errorCount: 0, avgDurationMs: 50 }),
    ]);
    expect(ctx.traceRepo.getServiceDependencies()).toEqual([]);
    expect(ctx.traceRepo.queryTraces({ serviceName: 'retired-worker' })).toEqual([]);
  });

  it('preserves other traces and does not accumulate spans on repeated replacement', () => {
    const other = { ...root(), id: 'd'.repeat(16), traceId: 'd'.repeat(32), serviceName: 'other' };
    ctx.traceService.ingestSpans([other]);
    const before = ctx.traceService.getTraceById(other.traceId);
    for (let index = 0; index < 3; index++) ctx.traceService.ingestSpans([root()]);
    expect(ctx.traceService.getTraceById(other.traceId)).toEqual(before);
    expect(ctx.db.prepare('SELECT COUNT(*) AS count FROM spans').get()?.count).toBe(2);
    expect(ctx.traceRepo.queryTraces()).toHaveLength(2);
  });

  it.each(['DELETE', 'INSERT'])('restores the original trace after a span %s failure and permits retry', (operation) => {
    const before = ctx.traceService.getTraceById(root().traceId);
    const metrics = ctx.traceRepo.getServiceMetrics();
    const dependencies = ctx.traceRepo.getServiceDependencies();
    ctx.db.exec(`CREATE TRIGGER reject_span_write BEFORE ${operation} ON spans
      BEGIN SELECT RAISE(ABORT, 'forced span failure'); END;`);
    const replacement = [{ ...root(), name: 'replacement', endTimeMs: 1050 }];
    expect(() => ctx.traceService.ingestSpans(replacement)).toThrow('forced span failure');
    expect(ctx.traceService.getTraceById(root().traceId)).toEqual(before);
    expect(ctx.traceRepo.getServiceMetrics()).toEqual(metrics);
    expect(ctx.traceRepo.getServiceDependencies()).toEqual(dependencies);
    ctx.db.exec('DROP TRIGGER reject_span_write;');
    ctx.traceService.ingestSpans(replacement);
    expect(ctx.traceService.getTraceById(root().traceId)!.rawSpans).toHaveLength(1);
  });

  it('rolls back a partially inserted replacement and preserves unrelated traces', () => {
    const other = { ...root(), id: 'd'.repeat(16), traceId: 'd'.repeat(32) };
    ctx.traceService.ingestSpans([other]);
    const before = ctx.traceService.getTraceById(root().traceId);
    const otherBefore = ctx.traceService.getTraceById(other.traceId);
    const replacement = [
      { ...root(), name: 'updated root' },
      { ...child(), id: 'c'.repeat(16), serviceName: 'new-worker' },
    ];
    ctx.db.exec(`CREATE TRIGGER reject_second_span BEFORE INSERT ON spans
      WHEN NEW.service_name = 'new-worker'
      BEGIN SELECT RAISE(ABORT, 'forced second span failure'); END;`);
    expect(() => ctx.traceService.ingestSpans(replacement)).toThrow('forced second span failure');
    expect(ctx.traceService.getTraceById(root().traceId)).toEqual(before);
    expect(ctx.traceService.getTraceById(other.traceId)).toEqual(otherBefore);
    expect(ctx.db.prepare('SELECT COUNT(*) AS count FROM spans').get()?.count).toBe(3);
    ctx.db.exec('DROP TRIGGER reject_second_span;');
    ctx.traceService.ingestSpans(replacement);
    expect(ctx.traceService.getTraceById(root().traceId)!.rawSpans.map((span) => span.id))
      .toEqual(replacement.map((span) => span.id));
    expect(ctx.traceService.getTraceById(other.traceId)).toEqual(otherBefore);
  });
});
