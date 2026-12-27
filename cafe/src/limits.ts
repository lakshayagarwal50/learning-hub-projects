// How often may somebody try? Counted in memory: after a restart, everybody starts again at zero.
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import type { Request, RequestHandler, Response } from 'express';
import { HttpError } from './errors.ts';

export type Attempts = { perVisitor: number; perAccount: number; minutes: number };
export const ATTEMPTS: Attempts = { perVisitor: 60, perAccount: 100, minutes: 15 };

export type Limits = { visitor: RequestHandler; account: RequestHandler };

export function createLimits({ perVisitor, perAccount, minutes }: Attempts): Limits {
  const limit = (most: number, tell: boolean, keyGenerator: (req: Request, res: Response) => string, skip?: (req: Request, res: Response) => boolean) => rateLimit({
    windowMs: minutes * 60_000, limit: most, standardHeaders: tell && 'draft-8', legacyHeaders: false, keyGenerator, ...(skip && { skip }),
    handler: (req, res, next) => next(new HttpError(429, 'too_many_attempts', 'Too many attempts. Please wait a little and try again', { headers: { 'Retry-After': String(minutes * 60) } })),
  });
  return {
    // One computer. A whole IPv6 network counts as one: at home, everybody has billions of addresses
    visitor: limit(perVisitor, true, (req) => ipKeyGenerator(req.ip ?? '')),
    // One account, no matter from how many computers. The body has been read already, but not checked.
    // It doesn't say how many tries are left: that would give away whether somebody else has just tried this account
    account: limit(perAccount, false, (req, res) => account(req, res)!, (req, res) => account(req, res) === undefined),
  };
}

// From the login, or because they're logged in already
function account(req: Request, res: Response): string | undefined {
  const email: unknown = res.locals.user?.email ?? req.body?.email;
  return typeof email === 'string' ? email.trim().toLowerCase().slice(0, 254) : undefined;
}
