import http from 'node:http';
import { once } from 'node:events';
import { createApp } from '../src/app.js';
import { createTaskStore } from '../src/tasks.js';

// A real server on a free port, with an empty list, for one test.
export async function startApp(t, { store = createTaskStore() } = {}) {
  const errors = [];
  const server = http.createServer(createApp({ store, logError: (err) => errors.push(err) }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });

  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  async function send(method, path, body, headers = { 'Content-Type': 'application/json' }) {
    const isRaw = body === undefined || typeof body === 'string' || body instanceof Uint8Array;
    const res = await fetch(base + path, {
      method,
      headers: body === undefined ? {} : headers,
      body: isRaw ? body : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, body: text ? JSON.parse(text) : undefined };
  }

  return { send, port, errors, server };
}
