import type { RequestHandler } from 'express';

export type LogLevel = 'info' | 'warn' | 'error';

export function logEvent(
  level: LogLevel,
  service: string,
  event: string,
  details: Record<string, unknown> = {},
): void {
  const entry = {
    ...details,
    timestamp: new Date().toISOString(),
    level,
    service,
    event,
  };
  process.stdout.write(`${JSON.stringify(entry)}\n`);
}

// Log request metadata only; never include request bodies or other sensitive values.
export function requestLogger(service: string): RequestHandler {
  return (req, res, next) => {
    const startedAt = Date.now();
    res.on('finish', () => {
      const level: LogLevel = res.statusCode >= 500
        ? 'error'
        : res.statusCode >= 400
          ? 'warn'
          : 'info';
      logEvent(level, service, 'http.request.completed', {
        method: req.method,
        route: req.route?.path ?? 'unmatched',
        statusCode: res.statusCode,
        durationMs: Date.now() - startedAt,
      });
    });
    next();
  };
}