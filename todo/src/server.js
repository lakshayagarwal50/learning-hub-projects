// Starts the server, and stops it politely.
import http from 'node:http';
import { createApp } from './app.js';
import { connect, explain } from './database.js';
import { createTaskStore } from './tasks.js';

const portText = process.env.PORT || '3000';
const port = Number(portText);
const host = process.env.HOST || '127.0.0.1'; // only this computer: the app has no login

if (!/^\d+$/.test(portText) || port > 65535) { // digits only: Number(' ') would be 0
  console.error(`PORT must be a number from 0 to 65535, not "${portText}"`);
  process.exit(1); // nothing has started yet, so nothing can be cut off
}

const databaseUrl = process.env.MONGODB_URL || 'mongodb://127.0.0.1:27017/todo';
const client = await connect(databaseUrl).catch((err) => {
  console.error(`Can't connect to the database: ${explain(err)}`);
  process.exit(1);
});

const app = createApp({ store: createTaskStore(client.db()) }); // db(): the one named in the address
let closing = false;

const server = http.createServer((req, res) => {
  // Browsers keep the line open after an answer. Once we're closing, hang up as soon as it's idle.
  const hangUp = () => { if (closing) server.closeIdleConnections(); };
  res.on('close', hangUp);
  req.on('close', hangUp); // after an early answer such as 413, the upload may end later
  app(req, res);
});

server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${port} is already in use` : err);
  process.exitCode = 1;
  client.close(); // or else the open connection would keep the program alive
});

server.listen(port, host, () => {
  console.log(`Listening on http://${host}:${server.address().port}`);
});

function shutDown(signal) {
  if (closing) return;
  closing = true;
  console.log(`${signal}: finishing the running requests`);
  server.close(async () => {
    await client.close(); // last: the running requests still needed it
    console.log('Closed');
  });
  setTimeout(() => {
    console.error('Some requests took too long, closing anyway');
    server.closeAllConnections();
    process.exitCode = 1;
  }, 10_000).unref();
}
process.on('SIGTERM', shutDown);
process.on('SIGINT', shutDown);
