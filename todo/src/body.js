// Reads a JSON body into req.body: two checks of our own, and then Express does the work.
import express from 'express';
import { HttpError } from './errors.js';

const MAX_BODY = 10 * 1024; // 10 KB is plenty for a task
const wrongType = (message) => new HttpError(415, 'unsupported_media_type', message);
const tooLarge = () => new HttpError(413, 'body_too_large', `The body must not be larger than ${MAX_BODY} bytes`);

// Express would quietly put a � where it can't read a character, and that's what we'd save. fatal: throws instead.
const verify = (req, res, bytes, encoding) => { new TextDecoder(encoding, { fatal: true }).decode(bytes); };

// strict: false lets null or 5 through as well. validate.js has a better message for those.
const parse = express.json({ limit: MAX_BODY, strict: false, inflate: false, verify });

export function jsonBody(req, res, next) {
  // Without this, Express would skip other types silently, and req.body would be undefined.
  if (!req.is('application/json')) throw wrongType('Send the body as application/json');

  const size = Number(req.get('Content-Length')); // NaN if the visitor doesn't say
  // Express would turn an empty body into {}.
  if (size === 0) throw new HttpError(400, 'invalid_json', 'The body is empty');
  // Express would let the whole upload arrive first, and only then say that it's too large.
  if (size > MAX_BODY) throw tooLarge();

  parse(req, res, (err) => next(err && translate(err)));
}

// Express's reader has its own names for what can go wrong. We translate them here, and not in errors.js:
// only here is it certain that the error comes from the reader.
function translate(err) {
  switch (err.type) {
    case 'entity.parse.failed': return new HttpError(400, 'invalid_json', 'The body is not valid JSON');
    case 'entity.too.large': return tooLarge();
    case 'entity.verify.failed': // the bytes aren't what the header says, or what we assume
    case 'charset.unsupported': return wrongType('Send the body in UTF-8');
    case 'encoding.unsupported': return wrongType('Send the body uncompressed');
    case 'request.aborted': return new HttpError(400, 'aborted', 'The visitor hung up'); // nobody will read this
    default: return err;
  }
}
