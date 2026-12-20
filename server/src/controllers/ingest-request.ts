export class IngestRequestError extends Error {}

/** Per request. Real traces are a few thousand spans; the request body limit applies as well. */
export const MAX_SPANS_PER_REQUEST = 10_000;
export const MAX_ATTRIBUTES_PER_OBJECT = 256;
export const MAX_EVENTS_PER_SPAN = 256;
const MAX_KEY_LENGTH = 256;
const MAX_SERVICE_NAME_LENGTH = 256;
const MAX_NAME_LENGTH = 1024;
const MAX_STATUS_MESSAGE_LENGTH = 8192;
const MAX_ATTRIBUTE_VALUE_LENGTH = 16_384;

const SPAN_FIELDS = new Set([
  'id', 'traceId', 'parentSpanId', 'serviceName', 'name', 'kind', 'statusCode', 'statusMessage',
  'startTimeMs', 'endTimeMs', 'attributes', 'events',
]);
const EVENT_FIELDS = new Set(['name', 'timestampMs', 'attributes']);

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function reject(path: string, requirement: string): never {
  throw new IngestRequestError(`${path} ${requirement}`);
}

function onlyFields(value: Record<string, unknown>, allowed: Set<string>, path: string): void {
  if (Object.keys(value).some((key) => !allowed.has(key))) {
    reject(path, `has a field that is not allowed; use only ${[...allowed].join(', ')}`);
  }
}

function atMost(value: unknown, length: number, path: string): void {
  if (typeof value === 'string' && value.length > length) reject(path, `must be at most ${length} characters`);
}

function checkAttributes(value: unknown, path: string): void {
  if (!object(value)) return; // The shared validator reports the wrong type.
  const entries = Object.entries(value);
  if (entries.length > MAX_ATTRIBUTES_PER_OBJECT) reject(path, `must have at most ${MAX_ATTRIBUTES_PER_OBJECT} attributes`);
  for (const [key, item] of entries) {
    if (key.length > MAX_KEY_LENGTH) reject(path, `has an attribute name longer than ${MAX_KEY_LENGTH} characters`);
    atMost(item, MAX_ATTRIBUTE_VALUE_LENGTH, `${path}["${key.slice(0, 40)}"]`);
  }
}

/**
 * Checks the request envelope before the span validator runs: the one allowed top-level field,
 * allowed span and event fields, and size caps. Types and values are validated by shared/span-input.ts.
 */
export function parseIngestRequest(body: unknown): unknown[] {
  if (!object(body)) reject('Request body', 'must be an object like { "spans": [...] }');
  onlyFields(body, new Set(['spans']), 'Request body');
  const spans = body.spans;
  if (!Array.isArray(spans)) reject('Request body', 'must contain { "spans": [...] }');
  if (spans.length > MAX_SPANS_PER_REQUEST) {
    reject('spans', `must have at most ${MAX_SPANS_PER_REQUEST.toLocaleString('en-US')} items per request; split the trace into smaller requests`);
  }

  spans.forEach((span: unknown, index: number) => {
    if (!object(span)) return; // The shared validator reports the wrong type.
    const path = `spans[${index}]`;
    onlyFields(span, SPAN_FIELDS, path);
    atMost(span.serviceName, MAX_SERVICE_NAME_LENGTH, `${path}.serviceName`);
    atMost(span.name, MAX_NAME_LENGTH, `${path}.name`);
    atMost(span.statusMessage, MAX_STATUS_MESSAGE_LENGTH, `${path}.statusMessage`);
    checkAttributes(span.attributes, `${path}.attributes`);
    if (Array.isArray(span.events)) {
      if (span.events.length > MAX_EVENTS_PER_SPAN) reject(`${path}.events`, `must have at most ${MAX_EVENTS_PER_SPAN} items`);
      span.events.forEach((event: unknown, eventIndex: number) => {
        if (!object(event)) return;
        const eventPath = `${path}.events[${eventIndex}]`;
        onlyFields(event, EVENT_FIELDS, eventPath);
        atMost(event.name, MAX_NAME_LENGTH, `${eventPath}.name`);
        checkAttributes(event.attributes, `${eventPath}.attributes`);
      });
    }
  });
  return spans;
}
