// Starts the server, and stops it politely.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from './app.ts';
import { databaseUrl } from './config.ts';
import { connect, explain } from './database.ts';
import { createMenuStore } from './menu/store.ts';

const portText = process.env.PORT || '3000';
const port = Number(portText);
const host = process.env.HOST || '127.0.0.1'; // only this computer, until the café has a login

if (!/^\d+$/.test(portText) || port > 65535) { // digits only: Number(' ') would be 0
  console.error(`PORT must be a number from 0 to 65535, not "${portText}"`);
  process.exit(1); // nothing has started yet, so nothing can be cut off
}

const connection = await connect(databaseUrl).catch((err: unknown) => {
  console.error(`Can't connect to the database: ${explain(err)}`);
  process.exit(1);
});
const menu = await createMenuStore(connection).catch((err: unknown) => {
  console.error(`Can't prepare the menu: ${explain(err)}`);
  process.exit(1);
});

const app = createApp({ menu });
let closing = false;

const server = http.createServer((req, res) => {
  // Browsers keep the line open after an answer. Once we're closing, hang up as soon as it's idle.
  res.on('close', () => { if (closing) server.closeIdleConnections(); });
  app(req, res);
});

server.on('error', (err: NodeJS.ErrnoException) => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${port} is already in use` : err);
  process.exitCode = 1;
  connection.close(); // or else the open connection would keep the program alive
});

server.listen(port, host, () => {
  console.log(`Listening on http://${host}:${(server.address() as AddressInfo).port}`);
});

function shutDown(signal: string) {
  if (closing) return;
  closing = true;
  console.log(`${signal}: finishing the running requests`);
  server.close(async () => {
    await connection.close(); // last: the running requests still needed it
    console.log('Closed');
  });
  setTimeout(() => {
    console.error('Some requests took too long, closing anyway');
    process.exit(1);
  }, 10_000).unref();
}
process.on('SIGTERM', shutDown);
process.on('SIGINT', shutDown);
