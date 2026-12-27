// The addresses for the staff. Only for managers.
import express, { type Response, type Router } from 'express';
import { notAllowed, type Guards, type LoggedIn } from '../accounts/guards.ts';
import { jsonBody } from '../body.ts';
import { checkBody } from '../checks.ts';
import { allowOnly, HttpError } from '../errors.ts';
import { newColleague, roleChange, type Colleague } from './schemas.ts';
import type { Refused, Staff } from './staff.ts';

const WRONG = 'invalid_input';

export function staffRoutes(staff: Staff, { mustBeAllowedTo, logged }: Guards): Router {
  const router = express.Router({ caseSensitive: true, strict: true });
  const managersOnly = mustBeAllowedTo('manage staff');

  router.use('/staff', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.route('/staff')
    .get(managersOnly, async (req, res: Response<Colleague[]>) => { res.json(await staff.list()); })
    .post(managersOnly, jsonBody, managersOnly, async (req, res: Response<Colleague, LoggedIn>) => {
      const { colleague } = orRefuse(await staff.add(res.locals.user.id, checkBody(newColleague, req.body, WRONG)));
      logged(res, `POST /staff/${colleague.id} as ${colleague.role}`);
      res.status(201).location(`/staff/${colleague.id}`).json(colleague);
    })
    .all(allowOnly('GET, HEAD, POST'));

  router.route('/staff/:id')
    .patch(managersOnly, jsonBody, managersOnly, async (req, res: Response<Colleague, LoggedIn>) => {
      const { role } = checkBody(roleChange, req.body, WRONG);
      const { colleague, changed } = orRefuse(await staff.change(res.locals.user.id, String(req.params.id), role));
      if (changed) logged(res, `PATCH /staff/${colleague.id} as ${colleague.role}`);
      res.json(colleague);
    })
    .delete(managersOnly, async (req, res: Response<unknown, LoggedIn>) => {
      const { removed } = orRefuse(await staff.remove(res.locals.user.id, String(req.params.id)));
      logged(res, `DELETE /staff/${removed}`);
      res.status(204).end();
    })
    .all(allowOnly('PATCH, DELETE'));

  return router;
}

function orRefuse<T extends object>(result: T | Refused): T {
  if (!('problem' in result)) return result;
  switch (result.problem) {
    case 'not_allowed': throw notAllowed();
    case 'own_role': throw new HttpError(403, 'own_role', 'Nobody can change their own role. Ask another manager');
    case 'no_account': throw new HttpError(404, 'no_account', 'There is no account with this address. They have to sign up first');
    case 'works_here': throw new HttpError(409, 'works_here', 'This person works here already. PATCH changes the role');
    case 'not_found': throw new HttpError(404, 'not_found', 'Nobody with this id works here');
  }
}
