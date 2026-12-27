// The addresses for accounts.
import express, { type RequestHandler, type Response, type Router } from 'express';
import { jsonBody } from '../body.ts';
import { checkBody } from '../checks.ts';
import { allowOnly, HttpError } from '../errors.ts';
import type { Accounts } from './accounts.ts';
import type { sessionCookie } from './cookie.ts';
import { notLoggedIn, type Guards, type LoggedIn } from './guards.ts';
import type { Limits } from '../limits.ts';
import { StolenPassword } from './stolen.ts';
import { emailOnly, login, newAccount, passwordChange, reset, type User } from './schemas.ts';

const WRONG = 'invalid_input';
// Like any other password that doesn't fit: the visitor sees it next to the field
const orStolen = (err: unknown) => {
  throw err instanceof StolenPassword ? new HttpError(400, WRONG, 'Something is wrong with this input', { fields: { password: 'is on a list of stolen passwords. Please choose another one' } }) : err;
};
const badLink = () => new HttpError(400, 'invalid_link', 'This link does not work any more. Please ask for a new one');

export function accountRoutes(accounts: Accounts, cookie: ReturnType<typeof sessionCookie>, { mustBeLoggedIn }: Guards, { visitor, account }: Limits): Router {
  const router = express.Router({ caseSensitive: true, strict: true });

  const neverCached: RequestHandler = (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  };
  router.use(['/signup', '/login', '/logout', '/me', '/password-reset'], neverCached);

  router.route('/signup')
    .post(visitor, jsonBody, async (req, res) => {
      await accounts.requestSignup(checkBody(emailOnly, req.body, WRONG).email);
      res.status(202).end(); // the same for everybody: only the mail says more
    })
    .all(allowOnly('POST'));

  router.route('/signup/finish')
    .post(visitor, jsonBody, async (req, res: Response<User>) => {
      const user = await accounts.finishSignup(checkBody(newAccount, req.body, WRONG)).catch(orStolen);
      if (!user) throw badLink();
      res.status(201).json(user);
    })
    .all(allowOnly('POST'));

  router.route('/login')
    .post(visitor, jsonBody, account, async (req, res: Response<User>) => {
      const entered = await accounts.logIn(checkBody(login, req.body, WRONG));
      if (!entered) throw new HttpError(401, 'wrong_login', 'The email address or the password is wrong');
      const old = cookie.read(req);
      if (old) await accounts.logOut(old);
      cookie.set(res, entered.token);
      res.json(entered.user);
    })
    .all(allowOnly('POST'));

  router.route('/logout')
    .post(async (req, res) => {
      const token = cookie.read(req);
      if (token) await accounts.logOut(token);
      cookie.clear(res);
      res.status(204).end();
    })
    .all(allowOnly('POST'));

  router.route('/me')
    .get(mustBeLoggedIn, (req, res: Response<User, LoggedIn>) => { res.json(res.locals.user); })
    .all(allowOnly('GET, HEAD'));

  router.route('/me/password')
    .post(visitor, mustBeLoggedIn, account, jsonBody, async (req, res: Response<unknown, LoggedIn>) => {
      const { current, password } = checkBody(passwordChange, req.body, WRONG);
      const changed = await accounts.changePassword(res.locals.user.id, current, password).catch(orStolen);
      if ('problem' in changed) throw changed.problem === 'logged_out' ? notLoggedIn() : new HttpError(403, 'wrong_password', 'The current password is wrong');
      cookie.set(res, changed.token);
      res.status(204).end();
    })
    .all(allowOnly('POST'));

  router.route('/me/sessions')
    .delete(mustBeLoggedIn, async (req, res: Response<unknown, LoggedIn>) => {
      await accounts.logOutEverywhere(res.locals.user.id);
      cookie.clear(res);
      res.status(204).end();
    })
    .all(allowOnly('DELETE'));

  router.route('/password-reset')
    .post(visitor, jsonBody, async (req, res) => {
      await accounts.requestReset(checkBody(emailOnly, req.body, WRONG).email);
      res.status(202).end();
    })
    .all(allowOnly('POST'));

  router.route('/password-reset/finish')
    .post(visitor, jsonBody, async (req, res) => {
      const { token, password } = checkBody(reset, req.body, WRONG);
      if (!await accounts.finishReset(token, password).catch(orStolen)) throw badLink();
      res.status(204).end();
    })
    .all(allowOnly('POST'));

  return router;
}
