// Reads a JSON body into req.body: a few checks of our own, and Express does the rest.
import express, { type RequestHandler } from 'express';
import { HttpError } from './errors.ts';

const MAX_BODY = 10 * 1024; // 10 KB is plenty for a dish
const wrongType = (message: string) => new HttpError(415, 'unsupported_media_type', message);
const empty = () => new HttpError(400, 'invalid_json', 'The body is empty');
const tooLarge = () => new HttpError(413, 'body_too_large', `The body must not be larger than ${MAX_BODY} bytes`);

const utf8 = new TextDecoder('utf-8', { fatal: true }); // fatal: throws, instead of putting a \ufffd where it can't read something

// Runs when the whole body is there, but before it's read as JSON. Express itself would turn an empty body into {},
// and would quietly damage text that isn't in UTF-8. Whatever is thrown here gets to translate(), with its type.
function verify(req: unknown, res: unknown, bytes: Buffer, encoding: string) {
  if (bytes.length === 0) throw Object.assign(new Error('empty'), { type: 'cafe.empty' });
  if (encoding !== 'utf-8') throw Object.assign(new Error('not UTF-8'), { type: 'charset.unsupported' });
  utf8.decode(bytes);
}

// strict: false lets null or 5 through as well. The schemas have a better message for those.
const parse = express.json({ limit: MAX_BODY, strict: false, inflate: false, verify });

export const jsonBody: RequestHandler = (req, res, next) => {
  const type = req.is('application/json'); // null: there's no body at all
  const size = Number(req.get('Content-Length')); // NaN if the visitor doesn't say
  if (type === null || size === 0) throw empty();
  // Without this, Express would skip other types silently, and req.body would be undefined.
  if (!type) throw wrongType('Send the body as application/json');
  // Express would let the whole upload arrive first, and only then say that it's too large.
  if (size > MAX_BODY) throw tooLarge();

  parse(req, res, (err) => next(err && translate(err)));
};

// Express's reader has its own names for what can go wrong. Only here is it certain that the error comes from the reader.
function translate(err: any) {
  switch (err.type) {
    case 'entity.parse.failed': return new HttpError(400, 'invalid_json', 'The body is not valid JSON');
    case 'entity.too.large': return tooLarge();
    case 'cafe.empty': return empty();
    case 'entity.verify.failed': // the decoder's own error
    case 'charset.unsupported': return wrongType('Send the body in UTF-8');
    case 'encoding.unsupported': return wrongType('Send the body uncompressed');
    case 'request.aborted': return new HttpError(400, 'aborted', 'The visitor hung up'); // nobody will read this
    default: return err;
  }
}
