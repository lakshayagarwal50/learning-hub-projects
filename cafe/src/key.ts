// Lets only those through who know the secret key. There are logins now, but no roles yet: café 4 replaces this.
import { createHash, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { HttpError } from './errors.ts';

// Hashes always have the same length, as timingSafeEqual needs it. It takes equally long however many characters
// are right. With ===, the time could give away how the key begins.
const hash = (text: string) => createHash('sha256').update(text).digest();

export function requireKey(key: string | undefined): RequestHandler {
  return (req, res, next) => {
    if (key === undefined) throw new HttpError(403, 'read_only', 'The menu cannot be changed: the café has no key');
    const sent = req.get('Authorization')?.match(/^Bearer +(\S+)$/i)?.[1];
    if (sent === undefined || !timingSafeEqual(hash(sent), hash(key))) {
      throw new HttpError(401, 'unauthorized', 'Send the right key: Authorization: Bearer <key>', { headers: { 'WWW-Authenticate': 'Bearer' } });
    }
    next();
  };
}
