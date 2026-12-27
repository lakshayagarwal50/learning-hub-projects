// What's new in to-do 3: the places where Express has habits of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { gzipSync } from 'node:zlib';
import { text } from 'node:stream/consumers';
import { startApp } from './helpers.js';

const JSON_TYPE = { 'Content-Type': 'application/json' };

// fetch adds headers of its own. Here, exactly what we write is sent.
async function raw(port, firstLine, headers = {}, body = '') {
  const socket = net.connect(port, '127.0.0.1');
  const lines = Object.entries({ Host: 'x', Connection: 'close', ...headers }).map(([name, value]) => `${name}: ${value}\r\n`);
  socket.write(`${firstLine} HTTP/1.1\r\n${lines.join('')}\r\n${body}`);
  const answer = await text(socket);
  const [head, ...rest] = answer.split('\r\n\r\n');
  return { status: Number(head.split(' ')[1]), head, body: rest.join('\r\n\r\n') };
}

test('every kind of answer is JSON, and hides the framework', async (t) => {
  const store = { list() { throw new Error('a bug'); }, get() {} };
  const { send } = await startApp(t, { store });
  const cases = [['GET', '/health', 200], ['GET', '/tasks/1', 404], ['GET', '/nothing', 404], ['PUT', '/tasks', 405],
    ['POST', '/tasks', 415], ['GET', '/tasks/%E0%A4%A', 400], ['GET', '/tasks', 500]];
  for (const [method, path, status] of cases) {
    const res = await send(method, path);
    assert.equal(res.status, status, `${method} ${path}`);
    assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(res.headers.get('x-powered-by'), null);
  }
});

test('OPTIONS is answered by us, not by Express', async (t) => {
  const { send } = await startApp(t);
  const res = await send('OPTIONS', '/tasks');
  assert.equal(res.status, 405);
  assert.equal(res.headers.get('allow'), 'GET, HEAD, POST');
});

test('ETag: 304 if nothing has changed, 200 if something has', async (t) => {
  const { send, port } = await startApp(t);
  await send('POST', '/tasks', { title: 'a' });
  const etag = (await send('GET', '/tasks')).headers.get('etag');

  const same = await raw(port, 'GET /tasks', { 'If-None-Match': etag });
  assert.equal(same.status, 304);
  assert.equal(same.body, '');

  await send('PATCH', '/tasks/1', { done: true });
  assert.equal((await raw(port, 'GET /tasks', { 'If-None-Match': etag })).status, 200);
});

test('an id may be written with %-signs', async (t) => {
  const { send } = await startApp(t);
  await send('POST', '/tasks', { title: 'a' });
  assert.equal((await send('GET', '/tasks/%31')).body.id, 1);
  assert.equal((await send('GET', '/tasks/1%2F2')).status, 404);
  assert.equal((await send('GET', '/nothing/%E0%A4%A')).status, 404);
});

test('the filter twice is an error, not a guess', async (t) => {
  const { send } = await startApp(t);
  for (const query of ['done=true&done=false', 'done=true&done=true']) {
    const res = await send('GET', `/tasks?${query}`);
    assert.equal(res.status, 400, query);
    assert.equal(res.body.error.code, 'invalid_filter');
  }
});

test('text that says nothing about its encoding, and isn\'t UTF-8: 415, and nothing damaged is saved', async (t) => {
  const { send } = await startApp(t);
  const type = { 'Content-Type': 'application/json' };
  const res = await send('POST', '/tasks', Buffer.from('{"title":"Caf\u00e9"}', 'latin1'), type);
  assert.deepEqual([res.status, res.body.error.code], [415, 'unsupported_media_type']);
  const wide = await send('POST', '/tasks', Buffer.from('{"title":"Caf\u00e9"}', 'utf16le'), { 'Content-Type': 'application/json; charset=utf-16le' });
  assert.deepEqual([wide.status, wide.body.title], [201, 'Caf\u00e9']); // UTF-16 is still fine, if it says so
});

test('compressed bodies and foreign alphabets are refused', async (t) => {
  const { send } = await startApp(t);
  const zipped = await send('POST', '/tasks', gzipSync('{"title":"a"}'), { ...JSON_TYPE, 'Content-Encoding': 'gzip' });
  const latin = await send('POST', '/tasks', '{"title":"a"}', { 'Content-Type': 'application/json; charset=latin1' });
  for (const res of [zipped, latin]) {
    assert.equal(res.status, 415);
    assert.equal(res.body.error.code, 'unsupported_media_type');
  }
});

test('a missing body and an empty body', async (t) => {
  const { port } = await startApp(t);
  const cases = [
    [JSON_TYPE, '', 415, 'unsupported_media_type'], // not even a length: there is no body
    [{ ...JSON_TYPE, 'Content-Length': 0 }, '', 400, 'invalid_json'],
    [{ ...JSON_TYPE, 'Transfer-Encoding': 'chunked' }, '0\r\n\r\n', 400, 'invalid_task'],
  ];
  for (const [headers, body, status, code] of cases) {
    const res = await raw(port, 'POST /tasks', headers, body);
    assert.equal(res.status, status, code);
    assert.equal(JSON.parse(res.body).error.code, code);
  }
});

test('an upload that does not say its size: refused at the end, and the connection still works', async (t) => {
  const { port } = await startApp(t);
  const socket = net.connect(port, '127.0.0.1');
  const piece = `${(5000).toString(16)}\r\n${'x'.repeat(5000)}\r\n`;
  socket.write('POST /tasks HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n');
  for (let i = 0; i < 10; i++) socket.write(piece);
  socket.write('0\r\n\r\nGET /health HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');
  const answers = await text(socket);
  assert.deepEqual(answers.match(/HTTP\/1\.1 \d+/g), ['HTTP/1.1 413', 'HTTP/1.1 200']);
  assert.match(answers, /body_too_large/);
});

test('the size limit is the same without a Content-Length', async (t) => {
  const { port } = await startApp(t);
  const chunked = { ...JSON_TYPE, 'Transfer-Encoding': 'chunked' };
  for (const [size, status] of [[10 * 1024, 201], [10 * 1024 + 1, 413]]) {
    const body = '{"title":"a"}'.padEnd(size);
    assert.equal((await raw(port, 'POST /tasks', chunked, `${size.toString(16)}\r\n${body}\r\n0\r\n\r\n`)).status, status);
  }
});

test('a visitor who hangs up in the middle of a long upload without a size', async (t) => {
  const { port, send, errors, server } = await startApp(t);
  const socket = net.connect(port, '127.0.0.1');
  socket.write(`POST /tasks HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n4e20\r\n${'x'.repeat(20_000)}`);
  const [req] = await once(server, 'request');
  while (req.readableFlowing !== true) await new Promise(setImmediate);
  socket.destroy();
  await once(req, 'close').catch(() => {});
  assert.equal((await send('GET', '/health')).status, 200);
  assert.deepEqual(errors, []);
});

test('nothing that is wrong with a request is logged as a bug', async (t) => {
  const { send, errors } = await startApp(t);
  await send('POST', '/tasks', '{"title":');
  await send('POST', '/tasks', 'x'.repeat(20_000));
  await send('GET', '/tasks/%E0%A4%A');
  await send('GET', '/nothing');
  assert.deepEqual(errors, []);
});

test('errors of ours that look like a mistake of the visitor are still bugs', async (t) => {
  const lookalikes = [
    Object.assign(new Error('secret'), { status: 418 }),
    Object.assign(new Error('secret'), { status: 413, type: 'entity.too.large' }),
    Object.assign(new Error('secret'), { type: 'request.aborted' }),
    new URIError('secret'), // for example from a decodeURIComponent of our own
  ];
  for (const err of lookalikes) {
    const { send, errors } = await startApp(t, { store: { list() { throw err; } } });
    const res = await send('GET', '/tasks');
    assert.equal(res.status, 500);
    assert.doesNotMatch(res.text, /secret/);
    assert.deepEqual(errors, [err]);
  }
});
