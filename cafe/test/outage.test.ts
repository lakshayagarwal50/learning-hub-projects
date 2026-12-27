// The database goes away while the program is running, and comes back.
import mongoose from 'mongoose';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { connect, explain } from '../src/database.ts';
import { createAccounts } from '../src/accounts/accounts.ts';
import { createMenuStore } from '../src/menu/store.ts';
import { createHours } from '../src/hours/hours.ts';
import { createOrders } from '../src/orders/orders.ts';
import { createStaff } from '../src/staff/staff.ts';
import { cable } from './cable.ts';
import { ASHA, brokenAccounts, brokenMenu, browser, freshDatabase, onAtlas, serve } from './helpers.ts';

// The real program waits for 3 seconds each time. Here, one second shows the same
const IMPATIENT = { serverSelectionTimeoutMS: 1000, waitQueueTimeoutMS: 1000, socketTimeoutMS: 1000 };

test('the real program waits for 3 seconds', async (t) => {
  const connection = await connect(freshDatabase(t).url);
  const { serverSelectionTimeoutMS, waitQueueTimeoutMS, socketTimeoutMS } = connection.getClient().options;
  await connection.close();
  assert.deepEqual([serverSelectionTimeoutMS, waitQueueTimeoutMS, socketTimeoutMS], [3000, 3000, 3000]);
});

describe('no database', { concurrency: true }, () => {
  for (const trouble of ['cut', 'frozen'] as const) {
    test(`the database is ${trouble}: 503, the program stays up, and recovers`, { skip: onAtlas && 'needs a direct line to MongoDB' }, async (t) => {
      const line = await cable(t, freshDatabase(t).url);
      const connection = await connect(line.url, IMPATIENT);
      t.after(() => connection.close());
      const parts = { connection, isStolen: async () => false, appUrl: 'http://localhost:3000', sendMail: async () => {}, later: (work: () => Promise<unknown>) => { work().catch(() => {}); } };
      const now = () => new Date();
      const hours = createHours({ connection, timeZone: 'Asia/Kolkata', now });
      const { send, port, errors } = await serve(t, {
        hours,
        orders: await createOrders({ connection, hours, now }),
        menu: await createMenuStore(connection),
        accounts: await createAccounts(parts),
        staff: createStaff(parts),
      });
      assert.equal((await send('/dishes')).status, 200);

      line.set(trouble);
      const asked = Date.now();
      const id = '0'.repeat(24);
      const tea = { name: 'tea', priceInPaise: 1, vegetarian: true, category: 'drinks' };
      const requests = [['/dishes'], ['/dishes?category=snacks'], ['/dishes?search=tea'], [`/dishes/${id}`], ['/categories'],
        ['/dishes', 'POST', tea], [`/dishes/${id}`, 'PATCH', { priceInPaise: 2 }], [`/dishes/${id}`, 'DELETE'], ['/staff'], ['/opening-hours'], ['/orders'], [`/orders/${id}`], ['/blocked-customers'], [`/blocked-customers/${id}`, 'DELETE'], [`/orders/${id}`, 'PATCH', { status: 'cooking' }],
        ['/login', 'POST', { email: ASHA.email, password: ASHA.password }], ['/signup', 'POST', { email: ASHA.email }], ['/password-reset', 'POST', { email: ASHA.email }],
        ['/signup/finish', 'POST', { token: 'x', name: 'Asha', password: ASHA.password }], ['/password-reset/finish', 'POST', { token: 'x', password: ASHA.password }]] as const;
      const answers = await Promise.all(requests.map(([path, method, body]) => send(path, method, body)));
      const visitor = browser(port);
      visitor.jar.cookie = 'session=x';
      const loggedIn = await Promise.all([visitor.get('/me'), visitor.post('/orders', {}, { 'idempotency-key': 'k' }), visitor.put('/opening-hours', {})]);
      assert.deepEqual(loggedIn.map(({ status }) => status), [503, 503, 503]); // not 401: that would log everybody out
      assert.ok(Date.now() - asked < 10_000, `took ${Date.now() - asked} ms`);
      for (const res of answers) {
        assert.equal(res.status, 503);
        assert.equal(res.body.error.code, 'database_unavailable');
        assert.doesNotMatch(res.text, /127\.0\.0\.1|mongo/i); // no details for visitors
      }
      assert.equal(errors.length, requests.length + 3); // but we want to know
      assert.equal((await send('/health')).status, 200);
      if (trouble === 'cut') assert.equal((await send('/dishes')).status, 503); // later, it fails in a different way

      if (trouble === 'frozen') line.set('cut'); // the stuck connections are gone for good
      line.set('on');
      assert.equal((await send('/dishes')).status, 200);
    });
  }
});

test('a database that is shutting down or changing its leader: 503. Any other complaint is a bug: 500', async (t) => {
  for (const [code, status] of [[91, 503], [189, 503], [10107, 503], [11600, 503], [11602, 503], [13435, 503], [13436, 503], [2, 500]] as const) {
    const problem = new mongoose.mongo.MongoServerError({ message: 'x', code });
    const { send, errors } = await serve(t, { menu: brokenMenu(problem), accounts: brokenAccounts(problem) });
    assert.equal((await send('/dishes')).status, status, String(code));
    const tea = { name: 'tea', priceInPaise: 1, vegetarian: true, category: 'drinks' };
    assert.equal((await send('/dishes', 'POST', tea)).status, status, String(code));
    assert.equal((await send('/login', 'POST', { email: ASHA.email, password: 'x' })).status, status, String(code));
    assert.equal(errors.length, 3);
  }
  const cut = await serve(t, { menu: brokenMenu(new mongoose.mongo.MongoNetworkError('cut in the middle of an answer')) });
  assert.equal((await cut.send('/dishes')).status, 503);
});

test('a piece of the password that is taken for a server name is not repeated', () => {
  for (const lookup of ['getaddrinfo', 'querySrv', 'queryTxt']) {
    assert.doesNotMatch(explain(new Error(`${lookup} ENOTFOUND s3cret.example`)), /s3cret/);
  }
});
