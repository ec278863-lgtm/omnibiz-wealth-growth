import { Request, Response, NextFunction } from 'express';
import { logger } from '../../utils/logger';

export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  if (err.type === 'entity.too.large') { err.status = 413; err.message = 'The file is too large'; }
  logger.error('Request error', { message: err.message, stack: err.stack });
  const known: [RegExp, number][] = [
    [/not found/i, 404], [/not authorized/i, 403],
    [/invalid|cannot|must|only|limit|revoked|expired|unsupported|below minimum|not available/i, 400],
  ];
  const status = err.status || err.statusCode || (err.name === 'ZodError' ? 400
    : known.find(([re]) => re.test(err.message))?.[1] ?? 500);
  res.status(status).json({
    error: status === 500 ? 'Internal server error' : err.message,
    ...(process.env.NODE_ENV === 'development' ? { stack: err.stack } : {}),
  });
}
