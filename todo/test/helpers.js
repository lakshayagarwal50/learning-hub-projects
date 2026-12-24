import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after } from 'node:test';
import { createApp } from '../src/app.js';
import { connect } from '../src/database.js';
import { createTaskStore } from '../src/tasks.js';

// Tests never touch your real tasks: each one gets a database of its own, and removes it afterwards.
const server = process.env.TEST_MONGODB_URL || 'mongodb://127.0.0.1:27017';
export const onAtlas = server.startsWith('mongodb+srv:');
const client = await connect(server).catch((err) => {
  throw new Error(`The tests need MongoDB at ${new URL(server).host}. See README.md. (${err.message})`);
});
after(() => client.close());

export function freshDatabase(t) {
  const name = `todo_test_${randomUUID().slice(0, 13)}`; // short: free Atlas clusters allow 38 bytes
  const db = client.db(name);
  t.after(() => db.dropDatabase());
  const url = new URL(server);
  url.pathname = name;
  return { db, url: url.href };
}

// A real server on a free port, with an empty list, for one test.
export async function startApp(t, { store } = {}) {
  store ??= createTaskStore(freshDatabase(t).db);
  const errors = [];
  const server = http.createServer(createApp({ store, logError: (err) => errors.push(err) }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });

  const { port } = server.address();
  return { send: sender(port), port, errors, server, store };
}

export function sender(port) {
  return async function send(method, path, body, headers = { 'Content-Type': 'application/json' }) {
    const isRaw = body === undefined || typeof body === 'string' || body instanceof Uint8Array;
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: body === undefined ? {} : headers,
      body: isRaw ? body : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, body: text ? JSON.parse(text) : undefined };
  };
}
