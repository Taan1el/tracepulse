export const TRACE_ID = 'a'.repeat(32);

export function spanId(n: number): string {
  return n.toString(16).padStart(16, '0');
}

/** One root span and `children` direct children, each carrying about 400 bytes of attributes like a real exporter's. */
export function traceBatch(children: number, traceId = TRACE_ID) {
  const spans = [{
    id: spanId(1), traceId, parentSpanId: null, serviceName: 'gateway', name: 'GET /orders', kind: 'SERVER',
    startTimeMs: 1000, endTimeMs: 2000, statusCode: 'OK', attributes: { 'http.status_code': 200 },
  }];
  for (let i = 0; i < children; i += 1) {
    spans.push({
      id: spanId(i + 2), traceId, parentSpanId: spanId(1), serviceName: i % 2 ? 'orders' : 'inventory', name: `query ${i}`,
      kind: 'CLIENT', startTimeMs: 1010 + i % 900, endTimeMs: 1020 + i % 900, statusCode: 'OK',
      attributes: { 'db.statement': `SELECT * FROM orders WHERE id = ${i} /* ${'x'.repeat(280)} */`, 'db.system': 'postgresql', 'net.peer.name': 'db.internal' },
    });
  }
  return { spans };
}
