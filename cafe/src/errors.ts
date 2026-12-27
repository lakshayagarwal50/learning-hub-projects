// Errors, and how they become answers.
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { isUnavailable } from './database.ts';

export type LogError = (err: unknown) => void;

export class HttpError extends Error {
  status: number;
  code: string;
  headers: Record<string, string>;
  fields: Record<string, string> | undefined; // what's wrong with each field, if that's what it's about

  constructor(status: number, code: string, message: string, more: { headers?: Record<string, string>; fields?: Record<string, string> } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.headers = more.headers ?? {};
    this.fields = more.fields;
  }
}

// The last stop for a request that no route wanted.
export const notFound: RequestHandler = () => {
  throw new HttpError(404, 'not_found', 'There is nothing at this address');
};

// The address exists, but not with this method. Express alone would say 404.
export function allowOnly(methods: string): RequestHandler {
  return () => {
    throw new HttpError(405, 'method_not_allowed', `Allowed here: ${methods}`, { headers: { Allow: methods } });
  };
}

// The last stop for every error. Express recognises it by its four parameters, so next has to stay.
export function errorHandler(logError: LogError): ErrorRequestHandler {
  return (err: unknown, req, res, next) => {
    const { status, code, message, headers, fields } = toAnswer(err);
    if (status >= 500) logError(err);
    res.status(status).set(headers).json({ error: { code, message, fields } }); // JSON leaves out what's undefined
  };
}

function toAnswer(err: unknown): HttpError {
  if (err instanceof HttpError) return err;
  // Express couldn't decode the id in the address. It adds the status: a URIError of our own wouldn't have one.
  if (err instanceof URIError && 'status' in err && err.status === 400) {
    return new HttpError(400, 'invalid_url', 'The address cannot be read');
  }
  if (isUnavailable(err)) return new HttpError(503, 'database_unavailable', 'The database is not answering, please try again');
  return new HttpError(500, 'internal_error', 'Something went wrong on our side'); // a bug
}
