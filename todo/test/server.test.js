import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { text } from 'node:stream/consumers';

const file = path.join(import.meta.dirname, '../src/server.js');

function start(t, env) {
  const child = spawn(process.execPath, [file], { env: { ...process.env, ...env } });
  t.after(() => child.kill('SIGKILL'));
  return child;
}

async function portOf(child) {
  const [line] = await once(child.stdout, 'data');
  return Number(String(line).match(/:(\d+)\s*$/)[1]);
}

for (const signal of ['SIGTERM', 'SIGINT']) {
  test(`${signal}: finishes the running request, then ends with 0`, async (t) => {
    const child = start(t, { PORT: '0' });
    const port = await portOf(child);
    const exited = once(child, 'exit');

    // half a request: the server has to wait for the rest
    const req = http.request({ port, method: 'POST', path: '/tasks', headers: { 'Content-Type': 'application/json' } });
    req.write('{"title":');
    await once(req, 'socket').then(([socket]) => socket.connecting && once(socket, 'connect'));
    await fetch(`http://127.0.0.1:${port}/health`); // by now, the half request has arrived too

    child.kill(signal);
    await once(child.stdout, 'data'); // "finishing the running requests"
    await assert.rejects(fetch(`http://127.0.0.1:${port}/health`, { headers: { connection: 'close' } })); // no new visitors

    req.end('"a"}');
    const answered = Date.now();
    const [res] = await once(req, 'response');
    assert.equal(res.statusCode, 201);
    await text(res);
    assert.deepEqual(await exited, [0, null]);
    assert.ok(Date.now() - answered < 2000, 'an idle open connection must not hold up the end');
  });
}

test('an upload that ends after it was refused does not hold up the end', async (t) => {
  const child = start(t, { PORT: '0' });
  const port = await portOf(child);
  const exited = once(child, 'exit');

  const socket = net.connect(port, '127.0.0.1');
  socket.write('POST /tasks HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 40000\r\n\r\n');
  socket.write(Buffer.alloc(20_000, 'x'));
  const [answer] = await once(socket, 'data');
  assert.match(String(answer), /^HTTP\/1\.1 413 /);

  child.kill('SIGTERM');
  await once(child.stdout, 'data');
  const uploaded = Date.now();
  socket.write(Buffer.alloc(20_000, 'x')); // the rest of the upload
  assert.deepEqual(await exited, [0, null]);
  assert.ok(Date.now() - uploaded < 2000);
});

test('a PORT that is not a port', async (t) => {
  for (const PORT of ['abc', '70000', '3.5', '-1', ' ', '1e4', '0x0']) {
    const child = start(t, { PORT });
    const [message, [code]] = await Promise.all([text(child.stderr), once(child, 'exit')]);
    assert.equal(code, 1, PORT);
    assert.match(message, /PORT must be a number/);
  }
});

test('a port that is taken', async (t) => {
  const port = String(await portOf(start(t, { PORT: '0' })));
  const child = start(t, { PORT: port });
  const [message, [code]] = await Promise.all([text(child.stderr), once(child, 'exit')]);
  assert.equal(code, 1);
  assert.match(message, /already in use/);
});
