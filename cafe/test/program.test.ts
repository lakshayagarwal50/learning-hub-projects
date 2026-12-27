// The whole program: starting and stopping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { text } from 'node:stream/consumers';
import { cable } from './cable.ts';
import { ASHA, browser, fill, freshDatabase, KEY, onAtlas, portOf, sender, start } from './helpers.ts';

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

test('wrong settings: all named at once, before anything starts, and the key is not shown', async (t) => {
  const { out, err, code } = await ended(start(t, { PORT: 'abc', MENU_KEY: 'too-short', APP_URL: 'http://cafe.example', MONGODB_URL: 'mongodb://127.0.0.1:1/cafe' }));
  assert.equal(code, 1);
  assert.match(err, /^PORT must be .+\nAPP_URL must be .+\nMENU_KEY must have .+\n$/);
  assert.doesNotMatch(err, /too-short/);
  assert.equal(out, '');
});

test('the key comes from the environment. Without it, the menu is read-only, and the program says so', async (t) => {
  const { connection, url: MONGODB_URL } = freshDatabase(t);
  const { dishes } = await fill(connection);
  const change = [`/dishes/${dishes[0]!._id}`, 'PATCH', { priceInPaise: 1600 }] as const;
  const open = start(t, { PORT: '0', MONGODB_URL, MENU_KEY: KEY });
  const [closed, opened] = await Promise.all([start(t, { PORT: '0', MONGODB_URL }), open].map(async (child) => {
    let said = '';
    child.stdout.on('data', (chunk) => { said += chunk; });
    while (!/:\d+\s*$/.test(said)) await once(child.stdout, 'data');
    return { said, answer: await sender(Number(said.match(/:(\d+)\s*$/)![1]))(...change) };
  }));
  assert.match(closed!.said, /read-only/);
  assert.deepEqual([closed!.answer.status, closed!.answer.body.error.code], [403, 'read_only']);
  assert.doesNotMatch(opened!.said, /read-only|only-for-the-tests/);
  assert.deepEqual([opened!.answer.status, opened!.answer.body.priceInPaise], [200, 1600]);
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

test('a menu or accounts that cannot be prepared: ends with 1', async (t) => {
  for (const [collection, twice, what] of [['dishes', { name: 'tea' }, 'menu'], ['users', { email: ASHA.email }, 'accounts']] as const) {
    const { connection, url } = freshDatabase(t);
    await connection.collection(collection).insertMany([{ ...twice }, { ...twice }]);
    const { out, err, code } = await ended(start(t, { PORT: '0', MONGODB_URL: url }));
    assert.equal(code, 1);
    assert.match(err, new RegExp(`^Can't prepare the ${what}: .*duplicate key`));
    assert.equal(out, '');
  }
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

test('signing up with the whole program: the mail is printed, and finished before the end', { skip: onAtlas && 'needs a direct line to MongoDB' }, async (t) => {
  const line = await cable(t, freshDatabase(t).url);
  const child = start(t, { PORT: '0', MONGODB_URL: line.url, APP_URL: 'https://cafe.example' });
  let said = '';
  child.stdout.on('data', (chunk) => { said += chunk; });
  const visitor = browser(await portOf(child));
  assert.match(said, /Mails are not sent yet/);

  await visitor.post('/signup', { email: ASHA.email });
  while (!said.includes('for one hour')) await once(child.stdout, 'data');
  const token = said.match(/https:\/\/cafe\.example\/finish-signup#token=([\w-]+)/)![1];
  assert.equal((await visitor.post('/signup/finish', { token, name: ASHA.name, password: ASHA.password })).status, 201);
  assert.match((await visitor.logIn()).set!, /^__Host-session=/);

  line.set('slow');
  await visitor.post('/password-reset', { email: ASHA.email });
  assert.doesNotMatch(said, /new-password/); // answered already, but the mail isn't written yet
  child.kill('SIGTERM');
  assert.deepEqual(await once(child, 'exit'), [0, null]);
  assert.match(said, /finishing the running requests[^]*new-password#token=[^]*Closed\n$/);
  assert.doesNotMatch(said, /chai with ginger/);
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
