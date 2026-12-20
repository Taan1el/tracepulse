import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pino, type DestinationStream, type Logger } from 'pino';
import { pinoHttp } from 'pino-http';

export type { Logger };

export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'authorization',
  'cookie',
  'password',
  'token',
  'secret',
  'apiKey',
  '*.authorization',
  '*.cookie',
  '*.password',
  '*.token',
  '*.secret',
  '*.apiKey',
];

export interface LoggerOptions {
  level?: string;
  stream?: DestinationStream;
}

/** JSON lines on stdout. Silent under tests unless a level is set. */
export function createLogger(options: LoggerOptions = {}): Logger {
  const level = options.level ?? process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info');
  return pino({
    level,
    base: { service: 'tracepulse' },
    redact: { paths: REDACT_PATHS, censor: '[Redacted]' },
    timestamp: pino.stdTimeFunctions.isoTime,
  }, options.stream);
}

const REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/** Reuses a well-formed incoming X-Request-Id, otherwise makes a new one. */
export function requestId(incoming: string | string[] | undefined): string {
  return typeof incoming === 'string' && REQUEST_ID.test(incoming) ? incoming : randomUUID();
}

type WithOriginalUrl = IncomingMessage & { originalUrl?: string };

// Inside a mounted router req.url has lost its prefix, so prefer the full path.
const fullPath = (req: IncomingMessage) => ((req as WithOriginalUrl).originalUrl ?? req.url)?.split('?')[0];

function cap(value: string | undefined, length = 200): string {
  return (value ?? '').replace(/[\r\n]/g, ' ').slice(0, length);
}

/** One log line per request. Headers and query strings are left out, so credentials sent there never reach the log. */
export function requestLogger(logger: Logger) {
  return pinoHttp({
    logger,
    genReqId: (req: IncomingMessage, res: ServerResponse) => {
      const id = requestId(req.headers['x-request-id']);
      res.setHeader('X-Request-Id', id);
      return id;
    },
    autoLogging: { ignore: (req) => req.url === '/livez' || req.url === '/readyz' },
    customLogLevel: (_req, res, error) => (error || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
    customSuccessMessage: (req, res) => `${req.method} ${cap(fullPath(req), 120)} ${res.statusCode}`,
    customErrorMessage: (req, res) => `${req.method} ${cap(fullPath(req), 120)} failed with ${res.statusCode}`,
    serializers: {
      req: (req: { id?: string; method?: string; url?: string; socket?: { remoteAddress?: string } }) => ({
        id: req.id,
        method: req.method,
        path: cap(req.url?.split('?')[0]),
        remoteAddress: req.socket?.remoteAddress,
      }),
      res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
    },
  });
}
