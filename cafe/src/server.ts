// Starts the server, and stops it politely.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createAccounts } from './accounts/accounts.ts';
import { printMail } from './accounts/mails.ts';
import { createStolenCheck } from './accounts/stolen.ts';
import { createApp } from './app.ts';
import { readConfig, type Config } from './config.ts';
import { connect, explain, isReady } from './database.ts';
import { createGoogle } from './google/client.ts';
import { createGoogleLogins } from './google/logins.ts';
import { createHours } from './hours/hours.ts';
import { createLater } from './later.ts';
import { createLog } from './log.ts';
import { createMenuStore } from './menu/store.ts';
import { createOrders } from './orders/orders.ts';
import { createPhotoFolder } from './photos/folder.ts';
import { createPhotos } from './photos/photos.ts';
import { createStaff } from './staff/staff.ts';

let config: Config;
try {
  config = readConfig(process.env);
} catch (err) {
  console.error((err as Error).message);
  process.exit(1); // nothing has started yet, so nothing can be cut off
}
const { PORT: port, HOST: host } = config;

const connection = await connect(config.MONGODB_URL).catch((err: unknown) => {
  console.error(`Can't connect to the database: ${explain(err)}`);
  process.exit(1);
});
const menu = await createMenuStore(connection).catch((err: unknown) => {
  console.error(`Can't prepare the menu: ${explain(err)}`);
  process.exit(1);
});

const log = createLog(config.LOG_LEVEL);
const logError = (err: unknown) => log.error({ err });
const { later, finished } = createLater(logError);
const appUrl = config.APP_URL;
const isStolen = config.STOLEN_PASSWORDS === 'off' ? async () => false : createStolenCheck(config.STOLEN_PASSWORDS, logError);
const accounts = await createAccounts({ connection, appUrl, sendMail: printMail, later, isStolen }).catch((err: unknown) => {
  console.error(`Can't prepare the accounts: ${explain(err)}`);
  process.exit(1);
});

const { GOOGLE_ISSUER: issuer, GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = config;
const google = clientId && clientSecret
  ? createGoogleLogins({ connection, appUrl, sendMail: printMail, later, accounts, google: createGoogle({ issuer, clientId, clientSecret }, `${appUrl}/login/google/callback`) })
  : undefined;

const staff = createStaff({ connection, appUrl, sendMail: printMail, later });

const now = () => new Date();
const hours = createHours({ connection, timeZone: config.TIME_ZONE, now });
const orders = await createOrders({ connection, hours, now }).catch((err: unknown) => {
  console.error(`Can't prepare the orders: ${explain(err)}`);
  process.exit(1);
});

const folder = await createPhotoFolder(config.PHOTOS_FOLDER, logError).catch((err: Error) => {
  console.error(`Can't prepare the folder for the photos: ${err.message}`);
  process.exit(1);
});
const photos = createPhotos({ menu, folder });

const app = createApp({ menu, accounts, staff, hours, orders, photos, appUrl, google, log, logError, logChange: (what) => log.info({ what }, 'change'), isReady: () => isReady(connection), proxies: config.PROXIES });
let closing = false;

const server = http.createServer((req, res) => {
  // Browsers keep the line open after an answer. Once we're closing, hang up as soon as it's idle.
  res.on('close', () => { if (closing) server.closeIdleConnections(); });
  app(req, res);
});

server.on('error', (err: NodeJS.ErrnoException) => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${port} is already in use` : `Can't open the café: ${err.message}`);
  process.exitCode = 1;
  connection.close(); // or else the open connection would keep the program alive
});

server.listen(port, host, () => {
  console.log('Mails are not sent yet, but printed here');
  console.log(`Listening on http://${host}:${(server.address() as AddressInfo).port}`);
});

function shutDown(signal: string) {
  if (closing) return;
  closing = true;
  console.log(`${signal}: finishing the running requests`);
  server.close(async () => {
    await finished(); // mails that are still on their way
    await connection.close(); // last: all of them still needed it
    console.log('Closed');
  });
  setTimeout(() => {
    console.error('Some requests took too long, closing anyway');
    process.exit(1);
  }, 10_000).unref();
}
process.on('SIGTERM', shutDown);
process.on('SIGINT', shutDown);
