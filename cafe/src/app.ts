// Puts everything together. Each part of the café brings its own routes.
import express, { type Express } from 'express';
import type { Accounts } from './accounts/accounts.ts';
import { sessionCookie } from './accounts/cookie.ts';
import { createGuards, type LogChange } from './accounts/guards.ts';
import { accountRoutes } from './accounts/routes.ts';
import { allowOnly, errorHandler, notFound, type LogError } from './errors.ts';
import { menuRoutes } from './menu/routes.ts';
import type { MenuStore } from './menu/store.ts';
import { apiDescription } from './openapi.ts';
import { ownSiteOnly } from './origin.ts';
import { staffRoutes } from './staff/routes.ts';
import type { Staff } from './staff/staff.ts';

export type AppParts = { menu: MenuStore; accounts: Accounts; staff: Staff; appUrl: string; logError?: LogError; logChange?: LogChange };

export function createApp({ menu, accounts, staff, appUrl, logError = console.error, logChange = console.log }: AppParts): Express {
  const app = express();
  app.disable('x-powered-by');
  app.enable('case sensitive routing'); // /HEALTH is not /health
  app.enable('strict routing'); //         and neither is /health/

  app.use(ownSiteOnly(appUrl));

  app.route('/health')
    .get((req, res) => { res.json({ status: 'ok' }); })
    .all(allowOnly('GET, HEAD'));

  app.route('/openapi.json')
    .get((req, res) => { res.json(apiDescription); })
    .all(allowOnly('GET, HEAD'));

  const cookie = sessionCookie(appUrl);
  const guards = createGuards(accounts, cookie, logChange);
  app.use(menuRoutes(menu, guards));
  app.use(accountRoutes(accounts, cookie, guards));
  app.use(staffRoutes(staff, guards));

  app.use(notFound);
  app.use(errorHandler(logError)); // last, so that it catches everything from above
  return app;
}
