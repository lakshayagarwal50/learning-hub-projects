// Puts everything together. Each part of the café brings its own routes.
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import type { Accounts } from './accounts/accounts.ts';
import { sessionCookie } from './accounts/cookie.ts';
import { createGuards, type LogChange } from './accounts/guards.ts';
import { accountRoutes } from './accounts/routes.ts';
import { allowOnly, errorHandler, HttpError, notFound, type LogError } from './errors.ts';
import type { Hours } from './hours/hours.ts';
import { hoursRoutes } from './hours/routes.ts';
import { menuRoutes } from './menu/routes.ts';
import type { MenuStore } from './menu/store.ts';
import { apiDescription } from './openapi.ts';
import type { Orders } from './orders/orders.ts';
import { orderRoutes } from './orders/routes.ts';
import { googleRoutes } from './google/routes.ts';
import { STEP_LASTS, type GoogleLogins } from './google/logins.ts';
import { ATTEMPTS, createLimits, type Attempts } from './limits.ts';
import { logRequests } from './log.ts';
import { ownSiteOnly } from './origin.ts';
import type { Photos } from './photos/photos.ts';
import { photoRoutes } from './photos/routes.ts';
import { staffRoutes } from './staff/routes.ts';
import type { Staff } from './staff/staff.ts';

export type AppParts = { menu: MenuStore; accounts: Accounts; staff: Staff; hours: Hours; orders: Orders; photos: Photos; appUrl: string; logError: LogError; logChange: LogChange; isReady(): Promise<boolean>;
  google?: GoogleLogins | undefined; attempts?: Attempts; proxies?: number; log?: Logger };

export function createApp({ menu, accounts, staff, hours, orders, photos, appUrl, logError, logChange, isReady, google, attempts = ATTEMPTS, proxies = 0, log }: AppParts): Express {
  const app = express();
  app.enable('case sensitive routing'); // /HEALTH is not /health
  app.enable('strict routing'); //         and neither is /health/

  app.set('trust proxy', proxies); // only then is what a proxy says about the visitor's address worth anything
  if (log) app.use(logRequests(log)); // first, so that it sees everything
  // We only send data and photos, and never a page. So a browser may do nothing at all with an answer.
  app.use(helmet({ contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } } }));

  app.use(ownSiteOnly(appUrl));

  app.route('/health')
    .get((req, res) => { res.json({ status: 'ok' }); })
    .all(allowOnly('GET, HEAD'));

  // Alive, and able to work. Whoever sends visitors to us asks this, and sends them elsewhere if it's a no.
  app.route('/health/ready')
    .get(async (req, res) => {
      if (!await isReady()) throw new HttpError(503, 'database_unavailable', 'The database is not answering, please try again');
      res.json({ status: 'ok' });
    })
    .all(allowOnly('GET, HEAD'));

  app.route('/openapi.json')
    .get((req, res) => { res.json(apiDescription); })
    .all(allowOnly('GET, HEAD'));

  const cookie = sessionCookie(appUrl);
  const limits = createLimits(attempts);
  const guards = createGuards(accounts, cookie, logChange);
  app.use(menuRoutes(menu, photos, guards));
  app.use(photoRoutes(photos, guards));
  app.use(accountRoutes(accounts, cookie, guards, limits));
  if (google) {
    app.use(googleRoutes({ logins: google, session: cookie, step: sessionCookie(appUrl, 'google', STEP_LASTS), appUrl, limit: limits.visitor, logError, forget: accounts.logOut }));
  }
  app.use(staffRoutes(staff, guards));
  app.use(hoursRoutes(hours, guards));
  app.use(orderRoutes(orders, guards));

  app.use(notFound);
  app.use(errorHandler(logError)); // last, so that it catches everything from above
  return app;
}
