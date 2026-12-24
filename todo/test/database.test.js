// What's new in to-do 2: tasks that last, and what happens when the database doesn't.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { text } from 'node:stream/consumers';
import { connect } from '../src/database.js';
import { createTaskStore } from '../src/tasks.js';
import { freshDatabase, onAtlas, sender, startApp } from './helpers.js';
import { portOf, start } from './program.js';

test('tasks and the id counter survive a restart', async (t) => {
  const { url: MONGODB_URL } = freshDatabase(t);
  const first = start(t, { PORT: '0', MONGODB_URL });
  const send1 = sender(await portOf(first));
  await send1('POST', '/tasks', { title: 'stays' });
  await send1('POST', '/tasks', { title: 'goes' });
  await send1('DELETE', '/tasks/2');
  const before = (await send1('GET', '/tasks')).body;
  first.kill('SIGTERM');
  assert.deepEqual(await once(first, 'exit'), [0, null]);

  const send2 = sender(await portOf(start(t, { PORT: '0', MONGODB_URL })));
  assert.deepEqual((await send2('GET', '/tasks')).body, before);
  assert.equal(before.length, 1);
  assert.equal((await send2('POST', '/tasks', { title: 'new' })).body.id, 3); // 2 is never used again
});

test('fifty tasks at the same moment get fifty ids', async (t) => {
  const { send } = await startApp(t);
  const answers = await Promise.all(Array.from({ length: 50 }, (_, i) => send('POST', '/tasks', { title: `task ${i}` })));
  const ids = answers.map((res) => res.body.id).sort((a, b) => a - b);
  assert.deepEqual(ids, Array.from({ length: 50 }, (_, i) => i + 1));
  assert.deepEqual((await send('GET', '/tasks')).body.map((task) => task.id), ids);
});

test('two changes at the same moment: both count', async (t) => {
  const { send } = await startApp(t);
  for (let id = 1; id <= 20; id++) {
    await send('POST', '/tasks', { title: 'old' });
    await Promise.all([send('PATCH', `/tasks/${id}`, { done: true }), send('PATCH', `/tasks/${id}`, { title: 'new' })]);
    const { title, done } = (await send('GET', `/tasks/${id}`)).body;
    assert.deepEqual({ title, done }, { title: 'new', done: true });
  }
});

test('what is stored: our id as _id, and a real date', async (t) => {
  const { db } = freshDatabase(t);
  await createTaskStore(db).create({ title: 'a' });
  const stored = await db.collection('tasks').findOne();
  assert.deepEqual(Object.keys(stored), ['_id', 'title', 'done', 'createdAt']);
  assert.equal(stored._id, 1);
  assert.ok(stored.createdAt instanceof Date);
});

test('no database at the start: ends with 1, and does not show the password', async (t) => {
  const addresses = [
    'mongodb://cook:s3cret@127.0.0.1:1/todo', // nobody there
    'postgres://cook:s3cret@127.0.0.1/todo', //  the wrong kind of address
    'mongodb://cook:a@s3cret/b@127.0.0.1/todo', // an @ in the password: the rest is taken for the server's name
  ];
  for (const MONGODB_URL of addresses) {
    const child = start(t, { PORT: '0', MONGODB_URL });
    const [out, err, [code]] = await Promise.all([text(child.stdout), text(child.stderr), once(child, 'exit')]);
    assert.equal(code, 1);
    assert.match(err, /Can't connect to the database/);
    assert.doesNotMatch(out + err, /s3cret/);
    assert.doesNotMatch(out, /Listening/); // nobody was let in
  }
});

// A stand-in for the network between the app and MongoDB, which can be cut or frozen.
async function cable(t, target) {
  const { hostname, port } = new URL(target);
  const ends = new Set();
  let state = 'on';
  const middle = net.createServer((a) => {
    if (state === 'cut') return a.destroy();
    const b = net.connect(Number(port), hostname);
    for (const [from, to] of [[a, b], [b, a]]) {
      ends.add(from);
      from.on('error', () => {});
      from.on('close', () => { ends.delete(from); to.destroy(); });
      from.on('data', (chunk) => { if (state === 'on') to.write(chunk); }); // frozen: swallowed
    }
  });
  middle.listen(0, '127.0.0.1');
  await once(middle, 'listening');
  t.after(() => { middle.close(); for (const end of ends) end.destroy(); });
  const url = new URL(target);
  url.port = middle.address().port;
  return {
    url: url.href,
    set(next) {
      state = next;
      if (next === 'cut') for (const end of ends) end.destroy();
    },
  };
}

for (const trouble of ['cut', 'frozen']) {
  test(`the database is ${trouble}: 503, the program stays up, and recovers`, { skip: onAtlas && 'needs a direct line to MongoDB' }, async (t) => {
    const line = await cable(t, freshDatabase(t).url);
    const client = await connect(line.url);
    t.after(() => client.close());
    const { send, errors } = await startApp(t, { store: createTaskStore(client.db()) });
    await send('POST', '/tasks', { title: 'a' });

    line.set(trouble);
    const asked = Date.now();
    const answers = await Promise.all([
      send('GET', '/tasks'), send('GET', '/tasks/1'), send('POST', '/tasks', { title: 'b' }),
      send('PATCH', '/tasks/1', { done: true }), send('DELETE', '/tasks/1'),
    ]);
    assert.ok(Date.now() - asked < 10_000, `took ${Date.now() - asked} ms`);
    for (const res of answers) {
      assert.equal(res.status, 503);
      assert.equal(res.body.error.code, 'database_unavailable');
      assert.doesNotMatch(res.text, /127\.0\.0\.1|mongo/i); // no details for visitors
    }
    assert.equal(errors.length, 5); // but we want to know
    assert.equal((await send('GET', '/health')).status, 200);
    // Later, the driver knows that the server is gone, and fails in a different way. Same answer.
    if (trouble === 'cut') assert.equal((await send('GET', '/tasks')).status, 503);

    line.set('on');
    if (trouble === 'frozen') line.set('cut'), line.set('on'); // the stuck connections are gone for good
    assert.equal((await send('GET', '/tasks/1')).status, 200);
  });
}
