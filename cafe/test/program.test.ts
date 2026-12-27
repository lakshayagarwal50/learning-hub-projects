// The whole program: starting and stopping.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { createEmulator } from 'emulate';
import type { Connection } from 'mongoose';
import { cable } from './cable.ts';
import { accountModels } from '../src/accounts/models.ts';
import { photoForm } from './pictures.ts';
import { ASHA, ashasHash, browser, everyDay, fill, freshDatabase, onAtlas, portOf, sender, start } from './helpers.ts';

const User = async (connection: Connection, email: string) => accountModels(connection).User.create({ name: 'Asha', email, passwordHash: await ashasHash() });

async function ended(child: ReturnType<typeof start>) {
  const [out, err, [code]] = await Promise.all([text(child.stdout), text(child.stderr), once(child, 'exit')]);
  return { out, err, code };
}

// Most of the time, these tests wait for a program to start. They can do that side by side
describe('the whole program', { concurrency: 4 }, () => {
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

  test('wrong settings: all named at once, before anything starts', async (t) => {
    const { out, err, code } = await ended(start(t, { PORT: 'abc', APP_URL: 'http://cafe.example', MONGODB_URL: 'mongodb://127.0.0.1:1/cafe' }));
    assert.equal(code, 1);
    assert.match(err, /^PORT must be .+\nAPP_URL must be .+\n$/);
    assert.equal(out, '');
  });

  test('the first manager is made on the command line, and the program writes down what they change', async (t) => {
    const { connection, url: MONGODB_URL } = freshDatabase(t);
    const { dishes } = await fill(connection);
    const { User } = accountModels(connection);
    await User.create({ name: 'Meera', email: 'meera@cafe.example', passwordHash: await ashasHash() });
    const child = start(t, { PORT: '0', MONGODB_URL });
    let said = '';
    child.stdout.on('data', (chunk) => { said += chunk; });
    const meera = browser(await portOf(child));
    const path = `/dishes/${dishes[0]!._id}`;
    await meera.logIn('meera@cafe.example');
    assert.equal((await meera.patch(path, { priceInPaise: 1600 })).status, 403);

    const make = (...who: string[]) => ended(start(t, { MONGODB_URL }, 'make-manager.ts', who));
    for (const [who, problem] of [[[], /say who/], [['meera'], /say who/], [['nobody@cafe.example'], /no account/]] as const) {
      const { out, err, code } = await make(...who);
      assert.deepEqual([out, code], ['', 1]);
      assert.match(err, problem);
    }
    assert.deepEqual(await make(' Meera@CAFE.example'), { out: 'Done. Please log in again\n', err: '', code: 0 });
    const old = await User.findOne({ email: 'meera@cafe.example' }).lean();
    assert.deepEqual(await make('MEERA@cafe.example'), { out: 'Already a manager. Nothing has changed\n', err: '', code: 0 });
    assert.deepEqual(await User.findOne({ email: 'meera@cafe.example' }).lean(), old);

    assert.equal((await meera.get('/me')).status, 401); // the old cookie doesn't become a manager's cookie
    const { id } = (await meera.logIn('meera@cafe.example')).body;
    assert.equal((await meera.patch(path, { priceInPaise: 1600 })).body.priceInPaise, 1600);
    while (!said.includes('PATCH')) await once(child.stdout, 'data');
    const line = said.split('\n').filter((text) => text.startsWith('{')).map((text) => JSON.parse(text)).find(({ msg }) => msg === 'change');
    assert.equal(line.what, `manager ${id}: PATCH ${path}`);
    assert.match(line.requestId, /^[\w-]{36}$/); // so that it can be found together with its request

    await User.create({ name: 'Ravi', email: 'ravi@cafe.example', passwordHash: 'x' });
    assert.equal((await meera.post('/staff', { email: 'ravi@cafe.example', role: 'staff' })).status, 201);
    while (!/Mail to ravi@cafe\.example[^]*http:\/\/localhost:3000\/login/.test(said)) await once(child.stdout, 'data');
  });

  test('with Google, with real limits, and with a log', async (t) => {
    const { url: MONGODB_URL } = freshDatabase(t);
    const standIn = await createEmulator({ service: 'google', port: 0 });
    t.after(() => standIn.close());
    const child = start(t, { PORT: '0', MONGODB_URL, GOOGLE_ISSUER: standIn.url, GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: 's3cret' });
    let said = '';
    child.stdout.on('data', (chunk) => { said += chunk; });
    const asha = browser(await portOf(child));
    const there = new URL((await asha.get('/login/google')).headers.get('location')!);
    assert.equal(there.origin, standIn.url);
    assert.deepEqual([there.searchParams.get('client_id'), there.searchParams.get('redirect_uri')], ['a', 'http://localhost:3000/login/google/callback']);
    assert.equal((await asha.get('/health/ready')).status, 200);
    const seen = [];
    for (let i = 0; i < 60; i++) seen.push((await asha.post('/login', {})).status);
    assert.deepEqual([seen.indexOf(429), seen.length], [59, 60]); // Google was the first of 60
    child.kill('SIGTERM');
    await once(child, 'exit');
    assert.match(said, /"route":"\/login\/google","status":303/);
    assert.ok(!said.includes('s3cret'));
  });

  // Each part has tests of its own. Here, the question is whether the program really connects them
  test('the settings arrive where they belong: proxies, the list of stolen passwords, the level of the log', { skip: onAtlas && 'needs a direct line to MongoDB' }, async (t) => {
    const hash = createHash('sha1').update(ASHA.password).digest('hex').toUpperCase();
    const list = http.createServer((req, res) => { res.end(`${hash.slice(5)}:3`); }).listen(0, '127.0.0.1');
    await once(list, 'listening');
    t.after(() => { list.close(); list.closeAllConnections(); });
    const line = await cable(t, freshDatabase(t).url);
    const child = start(t, { PORT: '0', MONGODB_URL: line.url, PROXIES: '1', LOG_LEVEL: 'error', STOLEN_PASSWORDS: `http://127.0.0.1:${(list.address() as AddressInfo).port}` });
    let said = '';
    child.stdout.on('data', (chunk) => { said += chunk; });
    const visitor = browser(await portOf(child));

    // Two visitors behind the same proxy are counted separately
    for (const address of ['203.0.113.1', '203.0.113.2']) {
      assert.match((await visitor.post('/login', {}, { 'x-forwarded-for': address })).headers.get('ratelimit')!, /r=59;/, address);
    }
    await visitor.post('/signup', { email: ASHA.email });
    while (!said.includes('for one hour')) await once(child.stdout, 'data');
    const token = said.match(/finish-signup#token=([\w-]+)/)![1];
    assert.match((await visitor.post('/signup/finish', { token, name: ASHA.name, password: ASHA.password })).body.error.fields.password, /stolen/);

    assert.equal((await visitor.get('/health/ready')).status, 200);
    line.set('cut');
    assert.equal((await visitor.get('/health/ready')).status, 503);
    assert.equal((await visitor.get('/dishes')).status, 503);
    while (!/"err":[^\n]*"msg":[^]*"route":"\/dishes","status":503/.test(said)) await once(child.stdout, 'data');
    assert.doesNotMatch(said, /"level":"info"/);
  });

  test('the café has its own clock: it goes on, and it hangs in the right time zone', async (t) => {
    const { connection, url: MONGODB_URL } = freshDatabase(t);
    const hourIn = (zone: string) => Temporal.Now.plainTimeISO(zone).hour;
    const TIME_ZONE = ['Pacific/Kiritimati', 'Asia/Tokyo'].find((zone) => hourIn(zone) < 22)!; // far away from UTC, and not close to midnight
    const text = (hour: number) => `${String(hour).padStart(2, '0')}:00`;
    const week = everyDay({ opens: text(Math.max(0, hourIn(TIME_ZONE) - 1)), closes: text(hourIn(TIME_ZONE) + 2) });
    await connection.collection<any>('settings').insertOne({ _id: 'hours', week });
    await User(connection, 'asha@cafe.example');
    const port = await portOf(start(t, { PORT: '0', MONGODB_URL, TIME_ZONE }));
    const asha = browser(port);
    const { id } = (await asha.logIn('asha@cafe.example')).body;
    assert.equal((await asha.get('/opening-hours')).body.openNow, true);

    // In a second, this one will have been waiting for 15 minutes
    const { insertedId } = await connection.collection('orders').insertOne({
      customer: new connection.base.Types.ObjectId(String(id)), customerName: 'asha', phone: '1234567', key: 'k', status: 'placed', items: [], totalInPaise: 1, note: '',
      placedAt: new Date(Date.now() - 15 * 60_000 + 1000), readyAt: null, forgiven: false,
    });
    assert.equal((await asha.get(`/orders/${insertedId}`)).body.status, 'placed');
    await new Promise((done) => setTimeout(done, 1100));
    assert.equal((await asha.get(`/orders/${insertedId}`)).body.status, 'expired');
  });

  test('photos survive a restart. Without a folder for them, the café does not open', async (t) => {
    const { connection, url: MONGODB_URL } = freshDatabase(t);
    const { dishes } = await fill(connection);
    await accountModels(connection).User.create({ name: 'Meera', email: 'meera@cafe.example', role: 'manager', passwordHash: await ashasHash() });
    const folder = await mkdtemp(path.join(os.tmpdir(), 'cafe-photos-'));
    t.after(() => rm(folder, { recursive: true }));
    const env = { PORT: '0', MONGODB_URL, PHOTOS_FOLDER: path.join(folder, 'photos') };
    const first = start(t, env);
    const meera = browser(await portOf(first));
    await meera.logIn('meera@cafe.example');
    const { photo } = (await meera.put(`/dishes/${dishes[0]!._id}/photo`, await photoForm())).body;
    first.kill('SIGTERM');
    await once(first, 'exit');
    assert.equal((await fetch(`http://127.0.0.1:${await portOf(start(t, env))}${photo}`)).status, 200);

    await writeFile(path.join(folder, 'file'), 'not a folder');
    const { err, code } = await ended(start(t, { ...env, PHOTOS_FOLDER: path.join(folder, 'file') }));
    assert.match(err, /^Can't prepare the folder for the photos: EEXIST.*\n$/);
    assert.equal(code, 1);
  });

  test('no database at the start: ends with 1, and does not show the password', async (t) => {
    const addresses = [
      'mongodb://cook:s3cret@127.0.0.1:1/cafe', // nobody there
      'postgres://cook:s3cret@127.0.0.1/cafe', //  the wrong kind of address
      'mongodb://cook:a@s3cret/b@127.0.0.1/cafe', // an @ in the password: the rest is taken for the server's name
    ];
    await Promise.all(addresses.flatMap((MONGODB_URL) => ['server.ts', 'seed.ts', 'make-manager.ts'].map(async (file) => {
      const { out, err, code } = await ended(start(t, { PORT: '0', MONGODB_URL }, file, [ASHA.email]));
      assert.equal(code, 1);
      assert.match(err, /^Can't (connect to the database|fill the menu|make a manager): .+\n$/);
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
    assert.doesNotMatch(said, /"level":"error"/); // STOLEN_PASSWORDS=off: nobody is asked, so nobody fails to answer
  });

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    test(`${signal}: finishes the running request, then ends with 0`, { skip: onAtlas && 'needs a direct line to MongoDB' }, async (t) => {
      const line = await cable(t, freshDatabase(t).url);
      const child = start(t, { PORT: '0', MONGODB_URL: line.url });
      let said = '';
      child.stdout.on('data', (chunk) => { said += chunk; });
      const port = await portOf(child);
      const exited = once(child, 'exit');
      line.set('slow'); // now an answer takes long enough to stop the program in between
      let answered = false;
      const running = sender(port)('/dishes').then((res) => { answered = true; return res; });
      await fetch(`http://127.0.0.1:${port}/health`);
      child.kill(signal);
      while (!said.includes('finishing the running requests')) await once(child.stdout, 'data');
      assert.equal(answered, false, 'the request must still be running, or else this test shows nothing');
      await assert.rejects(fetch(`http://127.0.0.1:${port}/health`, { headers: { connection: 'close' } })); // no new visitors
      assert.equal((await running).status, 200);
      const since = Date.now();
      assert.deepEqual(await exited, [0, null]);
      assert.ok(Date.now() - since < 3000, 'an idle open connection must not hold up the end');
    });
  }
});
