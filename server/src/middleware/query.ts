import type { NextFunction, Request, Response } from 'express';
import { sendProblem } from '../problem.js';

/** Rejects query parameters a route does not take. The names are not echoed back. */
export function allowQuery(allowed: string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (Object.keys(req.query).some((key) => !allowed.includes(key))) {
      sendProblem(res, 400, allowed.length === 0
        ? 'This endpoint takes no query parameters'
        : `Unknown query parameter; use only ${allowed.join(', ')}`);
      return;
    }
    next();
  };
}
