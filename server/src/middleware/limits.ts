import type { NextFunction, Request, RequestHandler, Response } from 'express';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { sendProblem } from '../problem.js';

/** A real trace batch is a few thousand spans, well under this. Every other route takes a few hundred bytes. */
export const INGEST_BODY_LIMIT = '4mb';
export const DEFAULT_BODY_LIMIT = '16kb';

export const ingestJson = express.json({ limit: INGEST_BODY_LIMIT, type: 'application/json' });
export const smallJson = express.json({ limit: DEFAULT_BODY_LIMIT, type: 'application/json' });

/** A request that carries a body must say it is JSON. A request with no body at all passes. */
export function requireJson(req: Request, res: Response, next: NextFunction): void {
  const empty = req.headers['content-length'] === '0' && req.headers['transfer-encoding'] === undefined;
  if (!empty && req.is('application/json') === false) {
    sendProblem(res, 415, 'Content-Type must be application/json');
    return;
  }
  next();
}

export function limiter(limit: number, what: string, windowMs = 60_000): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res) => {
      // express-rate-limit sets Retry-After before it calls this handler; the window is the fallback.
      const header = Number(res.getHeader('Retry-After'));
      const wait = Number.isFinite(header) && header >= 1 ? Math.ceil(header) : Math.ceil(windowMs / 1000);
      res.setHeader('Retry-After', String(wait));
      req.log?.warn({ limit, path: req.path }, 'Rate limit reached');
      sendProblem(res, 429, `Too many ${what}. Wait ${wait} ${wait === 1 ? 'second' : 'seconds'} and try again.`);
    },
  });
}
