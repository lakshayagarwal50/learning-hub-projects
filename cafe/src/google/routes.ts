// "Sign in with Google". Two of these addresses are opened by the browser itself, so they answer by sending it on to a page.
import express, { type RequestHandler, type Response, type Router } from 'express';
import type { sessionCookie } from '../accounts/cookie.ts';
import type { User } from '../accounts/schemas.ts';
import { googleConnect } from '../accounts/schemas.ts';
import { jsonBody } from '../body.ts';
import { checkBody } from '../checks.ts';
import { allowOnly, HttpError, type LogError } from '../errors.ts';
import { GoogleUnavailable } from './client.ts';
import { stateFor, type GoogleLogins } from './logins.ts';

type Cookie = ReturnType<typeof sessionCookie>;
type Parts = { logins: GoogleLogins; session: Cookie; step: Cookie; appUrl: string; limit: RequestHandler; logError: LogError; forget(token: string): Promise<void> };

export function googleRoutes({ logins, session, step, appUrl, limit, logError, forget }: Parts): Router {
  const router = express.Router({ caseSensitive: true, strict: true });
  const problem = (res: Response, what: string) => { step.clear(res); res.redirect(303, `${appUrl}/login?problem=${what}`); };

  async function enter(req: express.Request, res: Response, token: string) {
    const old = session.read(req);
    if (old) await forget(old);
    session.set(res, token);
    step.clear(res);
  }

  // Not from a foreign page: a hidden picture could use up a visitor's tries, and a link could swap their account.
  const fromHere: RequestHandler = (req, res, next) => {
    if (['same-origin', 'none', undefined].includes(req.get('Sec-Fetch-Site'))) return next();
    res.redirect(303, `${appUrl}/login`);
  };

  router.route('/login/google')
    .get(fromHere, limit, async (req, res) => {
      try {
        const { url, token } = await logins.begin();
        step.set(res, token); // whoever comes back has to be the same browser
        res.redirect(303, url);
      } catch (err) {
        if (!(err instanceof GoogleUnavailable)) throw err;
        logError(err);
        problem(res, 'google_unavailable');
      }
    })
    .all(allowOnly('GET, HEAD'));

  router.route('/login/google/callback')
    .get(async (req, res) => {
      const { state, code, error } = req.query;
      const token = step.read(req);
      // Without this, somebody could send a link that logs you in to their own account.
      // The cookie stays: it may belong to a second tab, which is still on its way.
      if (!token || state !== stateFor(token)) return res.redirect(303, `${appUrl}/login?problem=failed`);
      if (error === 'access_denied') return problem(res, 'cancelled');
      if (typeof code !== 'string') return problem(res, 'failed');
      try {
        const result = await logins.finish(token, code);
        if ('problem' in result) return problem(res, result.problem);
        if ('connect' in result) {
          step.set(res, result.connect);
          return res.redirect(303, `${appUrl}/connect-google`);
        }
        await enter(req, res, result.session);
        res.redirect(303, `${appUrl}/`);
      } catch (err) {
        if (!(err instanceof GoogleUnavailable)) throw err;
        logError(err);
        problem(res, 'google_unavailable');
      }
    })
    .all(allowOnly('GET, HEAD'));

  router.route('/login/google/connect')
    .post(limit, jsonBody, async (req, res: Response<User>) => {
      const { password } = checkBody(googleConnect, req.body, 'invalid_input');
      const token = step.read(req);
      const result = token ? await logins.connect(token, password) : { problem: 'expired' as const };
      if ('problem' in result) {
        throw result.problem === 'expired'
          ? new HttpError(400, 'invalid_link', 'That took too long. Please sign in with Google again')
          : new HttpError(403, 'wrong_password', 'The password is wrong');
      }
      await enter(req, res, result.session);
      res.json(result.user);
    })
    .all(allowOnly('POST'));

  return router;
}
