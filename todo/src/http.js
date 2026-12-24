// Small helpers around node:http: errors with a status, sending JSON, reading JSON.

const MAX_BODY = 10 * 1024; // 10 KB is plenty for a task

export class HttpError extends Error {
  constructor(status, code, message, headers = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

export function sendJson(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body), // bytes, not characters
    ...headers,
  });
  res.end(body); // for HEAD, Node leaves the body out by itself
}

export function sendError(res, { status, code, message, headers }) {
  sendJson(res, status, { error: { code, message } }, headers);
}

export async function readJson(req) {
  const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') {
    throw new HttpError(415, 'unsupported_media_type', 'Send the body as application/json');
  }

  const chunks = [];
  let size = 0;
  // Leaving a for await loop early normally destroys the request, and then the rest of it can't be
  // read any more. destroyOnReturn: false keeps it usable.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BODY) break;
    chunks.push(chunk);
  }
  if (size > MAX_BODY) {
    // Let the rest run through without keeping it. Otherwise it blocks the line, and the visitor's
    // next request on the same connection never gets an answer. Only works after the loop has ended.
    req.resume();
    throw new HttpError(413, 'body_too_large', `The body must not be larger than ${MAX_BODY} bytes`);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')); // join first, then decode
  } catch {
    throw new HttpError(400, 'invalid_json', 'The body is not valid JSON');
  }
}
