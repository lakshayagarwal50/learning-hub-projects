// Errors, and how they become answers.
import { isUnavailable } from './database.js';

export class HttpError extends Error {
  constructor(status, code, message, headers = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

// The last stop for a request that no route wanted.
export function notFound() {
  throw new HttpError(404, 'not_found', 'There is nothing at this address');
}

// The last stop for every error. Four parameters: that's how Express recognises an error handler,
// so next has to stay, although we don't use it.
export function errorHandler(logError) {
  return (err, req, res, next) => {
    const { status, code, message, headers } = toAnswer(err);
    if (status >= 500) logError(err);
    if (res.headersSent) return res.destroy(); // too late for a proper answer
    res.status(status).set(headers).json({ error: { code, message } });
  };
}

function toAnswer(err) {
  if (err instanceof HttpError) return err;
  // Express couldn't decode the id in the address. It adds the status: a URIError of our own wouldn't have one.
  if (err instanceof URIError && err.status === 400) return new HttpError(400, 'invalid_url', 'The address cannot be read');
  if (isUnavailable(err)) return new HttpError(503, 'database_unavailable', 'The database is not answering, please try again');
  return new HttpError(500, 'internal_error', 'Something went wrong on our side'); // a bug
}
