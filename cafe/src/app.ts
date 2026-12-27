// Puts everything together. Each part of the café brings its own routes.
import express, { type Express } from 'express';
import { allowOnly, errorHandler, notFound, type LogError } from './errors.ts';
import { menuRoutes } from './menu/routes.ts';
import type { MenuStore } from './menu/store.ts';

export function createApp({ menu, logError = console.error }: { menu: MenuStore; logError?: LogError }): Express {
  const app = express();
  app.disable('x-powered-by');
  app.enable('case sensitive routing'); // /HEALTH is not /health
  app.enable('strict routing'); //         and neither is /health/

  app.route('/health')
    .get((req, res) => { res.json({ status: 'ok' }); })
    .all(allowOnly('GET, HEAD'));

  app.use(menuRoutes(menu));

  app.use(notFound);
  app.use(errorHandler(logError)); // last, so that it catches everything from above
  return app;
}
