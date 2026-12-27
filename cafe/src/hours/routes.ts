// The opening hours. Everybody may read them, and managers set them.
import express, { type Response, type Router } from 'express';
import type { Guards, LoggedIn } from '../accounts/guards.ts';
import { jsonBody } from '../body.ts';
import { checkBody } from '../checks.ts';
import { allowOnly } from '../errors.ts';
import type { Hours } from './hours.ts';
import { week, type OpeningHours } from './schemas.ts';

export function hoursRoutes(hours: Hours, { mustBeAllowedTo, logged }: Guards): Router {
  const router = express.Router({ caseSensitive: true, strict: true });
  const managersOnly = mustBeAllowedTo('set the hours');

  router.route('/opening-hours')
    .get(async (req, res: Response<OpeningHours>) => { res.json(await hours.get()); })
    .put(managersOnly, jsonBody, managersOnly, async (req, res: Response<OpeningHours, LoggedIn>) => {
      const saved = await hours.set(checkBody(week, req.body, 'invalid_input'));
      logged(res, 'PUT /opening-hours');
      res.json(saved);
    })
    .all(allowOnly('GET, HEAD, PUT'));

  return router;
}
