import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { text } from 'node:stream/consumers';
import { startApp } from './helpers.js';

test('health', async (t) => {
  const { send } = await startApp(t);
  const res = await send('GET', '/health');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { status: 'ok' });
});

test('addresses that lead nowhere', async (t) => {
  const { send } = await startApp(t);
  await send('POST', '/tasks', { title: 'a' });
  for (const path of ['/', '/task', '/tasks/', '/tasks/99', '/tasks/abc', '/tasks/1.5', '/tasks/0', '/tasks/01',
    '/tasks/-1', '/tasks/1e0', '/tasks/1/more', '/TASKS', '//tasks', '/tasks/constructor']) {
    const res = await send('GET', path);
    assert.equal(res.status, 404, path);
    assert.equal(res.body.error.code, 'not_found');
  }
});

test('an address that cannot be read', async (t) => {
  const { send, errors } = await startApp(t);
  const res = await send('GET', '/tasks/%E0%A4%A');
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'invalid_url');
  assert.deepEqual(errors, []);
});

test('the right address with the wrong method', async (t) => {
  const { send } = await startApp(t);
  const cases = [['DELETE', '/tasks', 'GET, HEAD, POST'], ['PUT', '/tasks/1', 'GET, HEAD, PATCH, DELETE'], ['POST', '/health', 'GET, HEAD']];
  for (const [method, path, allow] of cases) {
    const res = await send(method, path);
    assert.equal(res.status, 405, `${method} ${path}`);
    assert.equal(res.headers.get('allow'), allow);
    assert.equal(res.body.error.code, 'method_not_allowed');
  }
});

test('HEAD: the same headers, no body', async (t) => {
  const { send } = await startApp(t);
  await send('POST', '/tasks', { title: 'चाय' });
  const get = await send('GET', '/tasks');
  const head = await send('HEAD', '/tasks');
  assert.equal(head.status, 200);
  assert.equal(head.text, '');
  assert.equal(head.headers.get('content-length'), get.headers.get('content-length'));
  assert.equal(Number(head.headers.get('content-length')), Buffer.byteLength(get.text));
});

test('HEAD works for one task and for health, too', async (t) => {
  const { send } = await startApp(t);
  await send('POST', '/tasks', { title: 'a' });
  for (const [path, status] of [['/health', 200], ['/tasks/1', 200], ['/tasks/99', 404]]) {
    const res = await send('HEAD', path);
    assert.equal(res.status, status, path);
    assert.equal(res.text, '');
  }
});

test('only application/json', async (t) => {
  const { send } = await startApp(t);
  const body = '{"title":"a"}';
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'application/jsonx', 'text/json', 'application/vnd.api+json']) {
    const res = await send('POST', '/tasks', body, { 'Content-Type': type });
    assert.equal(res.status, 415, type);
    assert.equal(res.body.error.code, 'unsupported_media_type');
  }
  assert.equal((await send('POST', '/tasks')).status, 415); // no body at all
  for (const type of ['application/json; charset=utf-8', 'Application/JSON']) {
    assert.equal((await send('POST', '/tasks', body, { 'Content-Type': type })).status, 201, type);
  }
});

test('broken JSON', async (t) => {
  const { send } = await startApp(t);
  for (const body of ['{"title":', '', 'title=a', "{'title':'a'}"]) {
    const res = await send('POST', '/tasks', new TextEncoder().encode(body));
    assert.equal(res.status, 400, body);
    assert.equal(res.body.error.code, 'invalid_json');
  }
});

test('the size limit: exactly 10 KB is allowed, one byte more is not', async (t) => {
  const { send } = await startApp(t);
  const task = '{"title":"a"}';
  assert.equal((await send('POST', '/tasks', task.padEnd(10 * 1024))).status, 201);
  const res = await send('POST', '/tasks', task.padEnd(10 * 1024 + 1));
  assert.equal(res.status, 413);
  assert.equal(res.body.error.code, 'body_too_large');
});

test('a huge body gets an answer, and the server goes on', async (t) => {
  const { send, errors } = await startApp(t);
  const res = await send('POST', '/tasks', Buffer.alloc(20 * 1024 * 1024, 'x'));
  assert.equal(res.status, 413);
  assert.equal((await send('GET', '/health')).status, 200);
  assert.deepEqual(errors, []);
});

test('a body that is too large is refused before all of it has arrived', async (t) => {
  const { port } = await startApp(t);
  const socket = net.connect(port, '127.0.0.1');
  socket.write('POST /tasks HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 1000000\r\n\r\n');
  socket.write(Buffer.alloc(20_000, 'x')); // and then nothing more
  const [answer] = await once(socket, 'data', { signal: AbortSignal.timeout(2000) });
  assert.match(String(answer), /^HTTP\/1\.1 413 /);
  socket.destroy();
});

test('after a body that is too large, the same connection still works', async (t) => {
  const { port } = await startApp(t);
  const socket = net.connect(port, '127.0.0.1');
  const size = 300_000; // arrives in several pieces, long after the limit
  socket.write(`POST /tasks HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: ${size}\r\n\r\n`);
  for (let sent = 0; sent < size; sent += size / 5) {
    socket.write(Buffer.alloc(size / 5, 'x'));
    await wait(5);
  }
  socket.write('GET /health HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');
  const answers = await text(socket);
  assert.deepEqual(answers.match(/HTTP\/1\.1 \d+/g), ['HTTP/1.1 413', 'HTTP/1.1 200']);
});

test('a character cut in half between two packets', async (t) => {
  const { port, send } = await startApp(t);
  const body = Buffer.from('{"title":"चाय"}');
  const socket = net.connect(port, '127.0.0.1');
  socket.setNoDelay(true);
  socket.write(`POST /tasks HTTP/1.1\r\nHost: x\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n`);
  socket.write(body.subarray(0, 11)); // one byte into the first letter
  await wait(50);
  socket.write(body.subarray(11));
  assert.match(await text(socket), /^HTTP\/1\.1 201 /);
  assert.equal((await send('GET', '/tasks/1')).body.title, 'चाय');
});

test('a visitor who hangs up halfway', async (t) => {
  const { port, send, errors, server } = await startApp(t);
  const socket = net.connect(port, '127.0.0.1');
  socket.write('POST /tasks HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"title":');
  const [req] = await once(server, 'request');
  socket.destroy();
  await once(req, 'close').catch(() => {});
  await wait(20);

  assert.deepEqual(errors, []);
  assert.deepEqual((await send('GET', '/tasks')).body, []);
});

test('a complete address in the request line', async (t) => {
  const { port } = await startApp(t);
  const socket = net.connect(port, '127.0.0.1');
  socket.write(`GET http://127.0.0.1:${port}/health HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
  assert.match(await text(socket), /^HTTP\/1\.1 200 /);
});

test('an address with two slashes is not taken for another host', async (t) => {
  const { port } = await startApp(t);
  const socket = net.connect(port, '127.0.0.1');
  socket.write('GET //evil.example/tasks HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');
  assert.match(await text(socket), /^HTTP\/1\.1 404 /);
});

test('a bug after the answer has begun: the connection is cut, the server goes on', async (t) => {
  const { port, send, errors, server } = await startApp(t, { store: { list: () => [] } });
  const express = t.mock.method(console, 'error', () => {}); // where Express itself would complain
  // For the next answer only: the beginning goes out, and then something breaks.
  server.prependOnceListener('request', (req, res) => {
    res.end = () => { res.write('['); throw new Error('broken halfway'); };
  });
  const socket = net.connect(port, '127.0.0.1');
  socket.write('GET /tasks HTTP/1.1\r\nHost: x\r\n\r\n');
  const answer = await text(socket); // ends only if the server hangs up
  assert.doesNotMatch(answer, /internal_error/); // no second answer inside the first one
  assert.deepEqual(errors.map((err) => err.message), ['broken halfway']);
  assert.equal(express.mock.callCount(), 0);
  assert.equal((await send('GET', '/health')).status, 200);
});

test('a bug in our code: 500, logged, and no details for the visitor', async (t) => {
  const store = { list() { throw new Error('secret detail'); } };
  const { send, errors } = await startApp(t, { store });
  const res = await send('GET', '/tasks');
  assert.equal(res.status, 500);
  assert.equal(res.body.error.code, 'internal_error');
  assert.doesNotMatch(res.text, /secret/);
  assert.deepEqual(errors.map((err) => err.message), ['secret detail']);
  assert.equal((await send('GET', '/health')).status, 200);
});

test('a bug after the body has been read: also 500, and logged', async (t) => {
  const store = { create() { throw new Error('secret detail'); } };
  const { send, errors } = await startApp(t, { store });
  assert.equal((await send('POST', '/tasks', { title: 'a' })).status, 500);
  assert.equal(errors.length, 1);
});
