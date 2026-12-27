// The log: one line of JSON for each thing that happens, so that programs can search it.
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import pino, { type DestinationStream, type Logger } from 'pino';

const current = new AsyncLocalStorage<{ requestId: string }>();

export function createLog(level: string, to?: DestinationStream): Logger {
  return pino({
    level,
    base: null, // no process number and no computer name in every line
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    serializers: { err: explained },
    mixin: () => ({ ...current.getStore() }), // every line knows which request it belongs to. A copy: Pino writes the line's own data into it
  }, to ?? pino.destination({ sync: true })); // written at once: the last line before a crash is the most interesting one
}

// Only what helps to find the mistake. Errors from the database can carry whole documents with them, names and addresses included.
function explained(err: unknown): object {
  if (!(err instanceof Error)) return { message: String(err) };
  const { name: type, message, stack, cause } = err;
  return { type, message, stack, ...(cause !== undefined && { cause: explained(cause) }) };
}

// Never the address as it was sent: there can be a code from Google in it, or what somebody was looking for.
export function logRequests(log: Logger): RequestHandler {
  return (req, res, next) => {
    const requestId = randomUUID(); // our own. What a visitor sends could be anything
    const start = performance.now();
    res.set('X-Request-Id', requestId); // so that somebody can say: "It was this one"
    current.run({ requestId }, () => {
      res.on('close', () => {
        const status = res.statusCode;
        const line = { method: req.method, route: (req.route?.path as string | undefined) ?? 'none', status, ms: Math.round(performance.now() - start), ...(!res.writableFinished && { hungUp: true }) };
        log[status >= 500 ? 'error' : 'info'](line, 'request');
      });
      next();
    });
  };
}
