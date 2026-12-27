// The whole program: starting and stopping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { text } from 'node:stream/consumers';
import { cable } from './cable.ts';
import { freshDatabase, onAtlas, portOf, sender, start } from './helpers.ts';

async function ended(child: ReturnType<typeof start>) {
  const [out, err, [code]] = await Promise.all([text(child.stdout), text(child.stderr), once(child, 'exit')]);
  return { out, err, code };
}

test('seed fills an empty database, once, and the menu survives a restart', async (t) => {
  const { url: MONGODB_URL } = freshDatabase(t);
  const first = await ended(start(t, { MONGODB_URL }, 'seed.ts'));
  assert.equal(first.err, '');
  assert.match(first.out, /^10 dishes/);
  assert.equal(first.code, 0);

  const cafe = start(t, { PORT: '0', MONGODB_URL });
  const menu = (await sender(await portOf(cafe))('/dishes')).body;
  assert.equal(menu.length, 10);
  assert.deepEqual([...new Set(menu.map((dish: any) => dish.category.slug))], ['snacks', 'mains', 'sweets', 'drinks']);

  const second = await ended(start(t, { MONGODB_URL }, 'seed.ts'));
  assert.equal(second.code, 1);
  assert.match(second.err, /not empty/);

  cafe.kill('SIGTERM');
  await once(cafe, 'exit');
  const again = sender(await portOf(start(t, { PORT: '0', MONGODB_URL })));
  assert.deepEqual((await again('/dishes')).body, menu);
});

test('no database at the start: ends with 1, and does not show the password', async (t) => {
  const addresses = [
    'mongodb://cook:s3cret@127.0.0.1:1/cafe', // nobody there
    'postgres://cook:s3cret@127.0.0.1/cafe', //  the wrong kind of address
    'mongodb://cook:a@s3cret/b@127.0.0.1/cafe', // an @ in the password: the rest is taken for the server's name
  ];
  await Promise.all(addresses.flatMap((MONGODB_URL) => ['server.ts', 'seed.ts'].map(async (file) => {
    const { out, err, code } = await ended(start(t, { PORT: '0', MONGODB_URL }, file));
    assert.equal(code, 1);
    assert.match(err, /^Can't (connect to the database|fill the menu): .+\n$/);
    assert.doesNotMatch(out + err, /s3cret/);
    assert.equal(out, ''); // nobody was let in
  })));
});

test('a menu that cannot be prepared: ends with 1', async (t) => {
  const { connection, url } = freshDatabase(t);
  await connection.collection('dishes').insertMany([{ name: 'tea' }, { name: 'tea' }]);
  const { out, err, code } = await ended(start(t, { PORT: '0', MONGODB_URL: url }));
  assert.equal(code, 1);
  assert.match(err, /^Can't prepare the menu: .*duplicate key/);
  assert.equal(out, '');
});

test('a PORT that is not a port, or is taken', async (t) => {
  await Promise.all(['abc', '70000', '3.5', '-1', ' ', '1e4'].map(async (PORT) => {
    const { err, code } = await ended(start(t, { PORT }));
    assert.equal(code, 1, PORT);
    assert.match(err, /PORT must be a number/);
  }));
  const { url: MONGODB_URL } = freshDatabase(t);
  const PORT = String(await portOf(start(t, { PORT: '0', MONGODB_URL })));
  const { err, code } = await ended(start(t, { PORT, MONGODB_URL }));
  assert.equal(code, 1);
  assert.match(err, /already in use/);
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  test(`${signal}: finishes the running request, then ends with 0`, { skip: onAtlas && 'needs a direct line to MongoDB' }, async (t) => {
    const line = await cable(t, freshDatabase(t).url);
    const child = start(t, { PORT: '0', MONGODB_URL: line.url });
    const port = await portOf(child);
    const exited = once(child, 'exit');
    line.set('slow'); // now an answer takes long enough to stop the program in between
    let answered = false;
    const running = sender(port)('/dishes').then((res) => { answered = true; return res; });
    await fetch(`http://127.0.0.1:${port}/health`);
    child.kill(signal);
    await once(child.stdout, 'data'); // "finishing the running requests"
    assert.equal(answered, false, 'the request must still be running, or else this test shows nothing');
    await assert.rejects(fetch(`http://127.0.0.1:${port}/health`, { headers: { connection: 'close' } })); // no new visitors
    assert.equal((await running).status, 200);
    const since = Date.now();
    assert.deepEqual(await exited, [0, null]);
    assert.ok(Date.now() - since < 3000, 'an idle open connection must not hold up the end');
  });
}
