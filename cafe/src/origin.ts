// Turns away changes that another website has started in a visitor's browser. The browser would send the cookie along.
import type { RequestHandler } from 'express';
import { HttpError } from './errors.ts';

const READING = ['GET', 'HEAD', 'OPTIONS'];

export function ownSiteOnly(appUrl: string): RequestHandler {
  return (req, res, next) => {
    const origin = req.get('Origin');
    if (READING.includes(req.method) || origin === appUrl) return next();
    // Every browser since 2023 says how the page and the server are related. No page can fake this header.
    // Without it: an old browser at least sends Origin, and curl sends neither.
    const site = req.get('Sec-Fetch-Site') ?? (origin === undefined ? 'none' : 'cross-site');
    if (site === 'same-origin' || site === 'none') return next();
    throw new HttpError(403, 'foreign_site', 'This request comes from another website');
  };
}
