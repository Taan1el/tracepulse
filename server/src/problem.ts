import type { NextFunction, Request, Response } from 'express';

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

const STATUS: Record<number, { title: string; slug: string }> = {
  400: { title: 'Bad Request', slug: 'invalid-request' },
  404: { title: 'Not Found', slug: 'not-found' },
  413: { title: 'Payload Too Large', slug: 'payload-too-large' },
  415: { title: 'Unsupported Media Type', slug: 'unsupported-media-type' },
  429: { title: 'Too Many Requests', slug: 'rate-limited' },
  500: { title: 'Internal Server Error', slug: 'internal-error' },
  503: { title: 'Service Unavailable', slug: 'unavailable' },
};

/**
 * RFC 9457 problem document. `success` and `error` stay in the body so clients written
 * against the earlier `{ success: false, error }` shape keep working.
 */
export function sendProblem(res: Response, status: number, detail: string): void {
  const known = STATUS[status] ?? { title: status >= 500 ? 'Server Error' : 'Request Error', slug: status >= 500 ? 'server-error' : 'request-error' };
  const requestId = res.locals.requestId as string | undefined;
  res.status(status).type(PROBLEM_CONTENT_TYPE).json({
    type: `urn:tracepulse:problem:${known.slug}`,
    title: known.title,
    status,
    detail,
    ...(requestId ? { instance: `urn:tracepulse:request:${requestId}` } : {}),
    success: false,
    error: detail,
  });
}

function sizeLabel(bytes: unknown): string {
  if (typeof bytes !== 'number' || bytes <= 0) return 'size';
  return bytes >= 1024 * 1024 ? `${bytes / (1024 * 1024)} MB` : `${Math.round(bytes / 1024)} KB`;
}

export function notFound(_req: Request, res: Response): void {
  sendProblem(res, 404, 'Not found');
}

/** The one place errors leave the server. Details go to the log; the response never carries a stack, SQL or path. */
export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(err);
    return;
  }
  const fields = typeof err === 'object' && err !== null ? err as { type?: unknown; limit?: unknown; status?: unknown; statusCode?: unknown } : {};
  switch (fields.type) {
    case 'entity.parse.failed':
      sendProblem(res, 400, 'Invalid JSON body');
      return;
    case 'entity.too.large':
      sendProblem(res, 413, `JSON body exceeds the ${sizeLabel(fields.limit)} limit`);
      return;
    case 'charset.unsupported':
      sendProblem(res, 415, 'Unsupported JSON charset');
      return;
    case 'encoding.unsupported':
      sendProblem(res, 415, 'Unsupported content encoding');
      return;
    case 'request.aborted':
    case 'request.size.invalid':
    case 'stream.encoding.set':
      sendProblem(res, 400, 'The request body could not be read');
      return;
  }
  const status = typeof fields.status === 'number' ? fields.status : fields.statusCode;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    sendProblem(res, status, STATUS[status]?.title ?? 'Request Error');
    return;
  }
  req.log?.error({ err }, 'Unhandled server error');
  sendProblem(res, 500, 'Internal Server Error');
}
