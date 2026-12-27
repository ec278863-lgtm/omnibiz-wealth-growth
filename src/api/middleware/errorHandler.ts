import { Request, Response, NextFunction } from 'express';
import { logger } from '../../utils/logger';

const KNOWN: [RegExp, number][] = [
  [/not found/i, 404], [/not authorized/i, 403],
  [/invalid|cannot|must|only|limit|revoked|expired|unsupported|below minimum|not available/i, 400],
];

/** Decides what the caller is told. Internal details stay in the server log. */
function describe(err: any, req: Request): [number, string] {
  if (err.name === 'ZodError') {
    const issues = err.issues.slice(0, 5).map((i: any) => ({ path: i.path, message: String(i.message).slice(0, 200) }));
    return [400, JSON.stringify(issues)];
  }
  if (err.type === 'entity.too.large') return [413, req.method === 'PUT' ? 'The file is too large' : 'The request is too large'];
  if (err.type === 'entity.parse.failed') return [400, 'The request is not valid JSON'];
  // Database errors: bad values are the caller's mistake, but the database's wording is never repeated.
  if (typeof err.severity === 'string') {
    return /^2[23]/.test(err.code) ? [400, 'That request has a value that is not allowed'] : [500, 'Internal server error'];
  }
  // Programming, system and cloud-storage errors.
  if (['TypeError', 'RangeError', 'ReferenceError'].includes(err.name) || err.syscall || err.$metadata) {
    return [500, 'Internal server error'];
  }
  const status = err.status || err.statusCode || KNOWN.find(([re]) => re.test(err.message))?.[1] || 500;
  return [status, status >= 500 && status !== 502 ? 'Internal server error' : err.message];
}

export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  const [status, message] = describe(err, req);
  logger.error('Request error', { status, message: String(err.message).slice(0, 1000), stack: status >= 500 ? err.stack : undefined });
  res.status(status).json({ error: message });
}
