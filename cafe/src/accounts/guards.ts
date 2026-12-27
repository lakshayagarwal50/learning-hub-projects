// The guards in front of an address: who is it, and may they do this?
import type { Request, RequestHandler } from 'express';
import { HttpError } from '../errors.ts';
import type { Accounts } from './accounts.ts';
import type { sessionCookie } from './cookie.ts';
import { may, type Permission } from './roles.ts';
import type { User } from './schemas.ts';

export type LoggedIn = { user: User }; // what a guard puts into res.locals
export type LogChange = (line: string) => void;
export type Guards = ReturnType<typeof createGuards>;

export const notLoggedIn = () => new HttpError(401, 'not_logged_in', 'Please log in first');
export const notAllowed = (fields?: Record<string, string>) => new HttpError(403, 'not_allowed', 'You are not allowed to do this', fields && { fields });

export function createGuards(accounts: Accounts, cookie: ReturnType<typeof sessionCookie>, logChange: LogChange) {
  // Asked again for every request, so a new role counts from the next click on.
  async function whoIsThere(req: Request): Promise<User> {
    const token = cookie.read(req);
    const user = token && await accounts.whoHas(token);
    if (!user) throw notLoggedIn();
    return user;
  }

  const mustBeLoggedIn: RequestHandler = async (req, res, next) => {
    res.locals.user = await whoIsThere(req);
    next();
  };

  // Stands in front of the body, so that strangers can't send us one, and once more behind it: somebody who sends the body slowly
  // may have been logged out in the meantime.
  const mustBeAllowedTo = (what: Permission): RequestHandler => async (req, res, next) => {
    const user = res.locals.user = await whoIsThere(req);
    if (!may(user.role, what)) throw notAllowed();
    next();
  };

  // Who has changed what? Ids only: a log is read by many people, and names are none of their business.
  // Called as soon as something is saved, and not when the answer has arrived: somebody who hangs up has changed it all the same.
  const logged = ({ locals: { user } }: { locals: LoggedIn }, what: string) => logChange(`${user.role} ${user.id}: ${what}`);

  return { mustBeLoggedIn, mustBeAllowedTo, logged };
}
