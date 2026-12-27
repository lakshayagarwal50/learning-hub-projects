// Ordering ahead, and what happens to an order.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { isOpen } from '../src/hours/hours.ts';
import { menuModels } from '../src/menu/models.ts';
import { orderModel } from '../src/orders/models.ts';
import { NEXT, STATUSES, type Status } from '../src/orders/status.ts';
import { createHours } from '../src/hours/hours.ts';
import { createOrders } from '../src/orders/orders.ts';
import { everyDay, freshDatabase, slowSender, startAccounts } from './helpers.ts';

const code = (res: { status: number; body: any }) => [res.status, res.body?.error?.code];
const nobody = '0'.repeat(24);
const MINUTE = 60_000;
const DAY_HOURS = { opens: '09:00', closes: '21:00' };

// An open café, with Asha and Zoya as customers, Ravi in the kitchen, and Meera. It's Monday, 12:00.
async function startCafe(t: TestContext) {
  const cafe = await startAccounts(t, { withMenu: true });
  const [asha, zoya, ravi, meera] = await Promise.all([cafe.hire('customer', 'asha'), cafe.hire('customer', 'zoya'), cafe.hire('staff', 'ravi'), cafe.hire('manager', 'meera')]);
  await cafe.hours.set(everyDay(DAY_HOURS) as any);
  const [tea, samosa, soldOut] = cafe.dishes.map((dish) => String(dish._id));
  const Order = orderModel(cafe.connection);
  type Person = typeof asha;
  let keys = 0;
  const twoTeas = { items: [{ dish: tea!, quantity: 2 }], totalInPaise: 3000, phone: '98765 43210' };
  const place = (person: Person, body: unknown = twoTeas, key = `key-${++keys}`) => person.post('/orders', body, { 'idempotency-key': key });
  const set = (person: Person, id: string, status: string) => person.patch(`/orders/${id}`, { status });
  const later = (minutes: number) => { cafe.clock.now = new Date(cafe.clock.now.getTime() + minutes * MINUTE); };
  // An order that has gone all the way to this status
  async function orderThatIs(status: string, person = asha) {
    const { id } = (await place(person)).body;
    const way: Record<string, string[]> = { placed: [], cooking: ['cooking'], ready: ['cooking', 'ready'], collected: ['cooking', 'ready', 'collected'], not_collected: ['cooking', 'ready', 'not_collected'], cancelled: ['cancelled'], refused: ['refused'], expired: [] };
    for (const step of way[status]!) {
      if (step === 'not_collected') later(30);
      assert.equal((await set(ravi, id, step)).status, 200, step);
    }
    if (status === 'expired') later(15);
    return id as string;
  }
  return { ...cafe, asha, zoya, ravi, meera, tea: tea!, samosa: samosa!, soldOut: soldOut!, Order, twoTeas, place, set, later, orderThatIs };
}

test('Asha orders, Ravi cooks, and she picks it up', async (t) => {
  const { asha, ravi, meera, tea, samosa, place, set, later, changes, errors } = await startCafe(t);
  const res = await place(asha, { items: [{ dish: tea, quantity: 2 }, { dish: samosa, quantity: 1 }], totalInPaise: 5500, phone: ' +91 98765-43210 ', note: ' No onions ' });
  const { id } = res.body;
  const order = {
    id, status: 'placed',
    items: [{ dish: tea, name: 'tea', priceInPaise: 1500, quantity: 2 }, { dish: samosa, name: 'samosa', priceInPaise: 2500, quantity: 1 }],
    totalInPaise: 5500, note: 'No onions', placedAt: '2026-12-28T06:30:00.000Z', readyAt: null,
  };
  assert.deepEqual([res.status, res.headers.get('location'), res.headers.get('cache-control')], [201, `/orders/${id}`, 'no-store']);
  assert.deepEqual(res.body, order); // without the phone number
  assert.deepEqual((await asha.get(`/orders/${id}`)).body, order);

  const customer = { name: 'asha', phone: '+91 98765-43210' };
  for (const person of [ravi, meera]) assert.deepEqual((await person.get(`/orders/${id}`)).body, { ...order, customer });
  assert.deepEqual((await set(ravi, id, 'cooking')).body, { ...order, status: 'cooking', customer });
  later(10);
  assert.deepEqual((await set(ravi, id, 'ready')).body, { ...order, status: 'ready', readyAt: '2026-12-28T06:40:00.000Z', customer });
  later(5);
  assert.deepEqual((await set(meera, id, 'collected')).body, { ...order, status: 'collected', readyAt: '2026-12-28T06:40:00.000Z', customer });
  assert.deepEqual(changes, [`customer ${asha.id}: POST /orders/${id}`, `staff ${ravi.id}: PATCH /orders/${id} cooking`, `staff ${ravi.id}: PATCH /orders/${id} ready`, `manager ${meera.id}: PATCH /orders/${id} collected`]);
  assert.deepEqual(errors, []);
});

test('an order is a receipt: later changes to the menu do not touch it', async (t) => {
  const { asha, meera, tea, place } = await startCafe(t);
  const { body: before } = await place(asha);
  assert.equal((await meera.patch(`/dishes/${tea}`, { name: 'Masala tea', priceInPaise: 9900 })).status, 200);
  assert.deepEqual((await asha.get(`/orders/${before.id}`)).body, before);
  await meera.delete(`/dishes/${tea}`);
  assert.deepEqual((await asha.get(`/orders/${before.id}`)).body, before);
});

test('what cannot be ordered', async (t) => {
  const { asha, tea, soldOut, twoTeas, place, Order, meera } = await startCafe(t);
  const items = (...list: [string, number][]) => ({ ...twoTeas, items: list.map(([dish, quantity]) => ({ dish, quantity })) });
  assert.deepEqual((await place(asha, items([tea, 1], [soldOut, 1], [nobody, 1], ['x', 1], ['__proto__', 1]))).body.error, {
    code: 'dish_unavailable', message: 'Not everything can be ordered', fields: { [soldOut]: 'is sold out', [nobody]: 'is not on the menu', x: 'is not on the menu', ['__proto__']: 'is not on the menu' },
  });
  assert.deepEqual(code(await place(asha, { ...items(['__proto__', 5]), totalInPaise: 0 })), [409, 'dish_unavailable']);
  for (const totalInPaise of [2999, 3001, 1, 0, -1]) assert.deepEqual(code(await place(asha, { ...twoTeas, totalInPaise })), [409, 'price_changed']);
  await meera.patch(`/dishes/${tea}`, { priceInPaise: 1600 });
  const res = await place(asha);
  assert.deepEqual([res.status, res.body.error.message], [409, 'The menu has changed. The total is 3200 paise now']);
  assert.equal(await Order.countDocuments(), 0);
});

test('wrong orders: 400, and which field it is', async (t) => {
  const { asha, tea, twoTeas, place, Order } = await startCafe(t);
  const fields = async (change: object) => (await place(asha, { ...twoTeas, ...change })).body.error?.fields;
  const list = 'must be a list of dishes and quantities';
  for (const [items, message] of [
    [undefined, 'is missing'], [[], 'must not be empty'], ['x', list], [[5], list], [[{ dish: tea, quantity: 0 }], 'must be at least 1'], [[{ dish: tea, quantity: 21 }], 'must be at most 20'], [[{ dish: tea, quantity: 1.5 }], 'must be a whole number'],
    [[{ dish: tea, quantity: 1 }, { dish: tea, quantity: 2 }], 'must have each dish only once, with a quantity'], [[{ dish: tea }], 'is missing'], [[{ dish: tea, quantity: 1 }, { dish: tea.toUpperCase(), quantity: 2 }], 'must have each dish only once, with a quantity'], [[{ dish: { $ne: null }, quantity: 1 }], 'must be the id of a dish'],
    [[{ dish: 'x'.repeat(101), quantity: 1 }], 'is not the id of a dish'], [Array.from({ length: 21 }, (_, i) => ({ dish: String(i), quantity: 1 })), 'must have at most 20 dishes'],
  ]) assert.deepEqual(await fields({ items }), { items: message }, JSON.stringify(items)?.slice(0, 60));
  assert.deepEqual(await fields({ items: [{ dish: tea, quantity: 2, priceInPaise: 1 }] }), { priceInPaise: 'is not a field that can be sent' });
  for (const phone of ['123456', '1234567890123456', 'call me', '98765  43210', '+', '98765x43210', '']) assert.deepEqual(await fields({ phone }), { phone: 'must be a phone number with 7 to 15 digits' }, phone);
  assert.deepEqual(await fields({ phone: 9876543210, note: 'x'.repeat(201), status: 'ready', customer: nobody, totalInPaise: '3000' }), {
    phone: 'must be a phone number', note: 'must have at most 200 characters', status: 'is not a field that can be sent', customer: 'is not a field that can be sent', totalInPaise: 'must be a whole number',
  });
  for (const key of ['', 'x'.repeat(101), 'two words', 'é']) assert.deepEqual(code(await place(asha, twoTeas, key)), [400, 'invalid_key'], key);
  assert.deepEqual(code(await asha.post('/orders', twoTeas)), [400, 'invalid_key']);
  assert.equal(await Order.countDocuments(), 0);
  for (const phone of ['1234567', '+123456789012345']) {
    const { status, body } = await place(asha, { ...twoTeas, phone, note: 'x'.repeat(200) }, 'x'.repeat(100) + phone.slice(100));
    if (phone === '1234567') { assert.equal(status, 201); assert.equal((await asha.patch(`/orders/${body.id}`, { status: 'cancelled' })).status, 200); }
    else assert.deepEqual(code({ status, body }), [422, 'key_reused']);
  }
});

test('the same order five times at once: one order, and five times the same answer', async (t) => {
  const { asha, zoya, samosa, twoTeas, place, set, Order, changes, later } = await startCafe(t);
  const answers = await Promise.all(Array.from({ length: 5 }, () => place(asha, twoTeas, 'k-81')));
  assert.deepEqual(answers.map(({ status }) => status), [201, 201, 201, 201, 201]);
  for (const { body, headers } of answers) assert.deepEqual([body, headers.get('location')], [answers[0]!.body, `/orders/${body.id}`]);
  assert.equal(await Order.countDocuments(), 1);
  assert.equal(changes.length, 1);

  for (const other of [{ note: 'x' }, { phone: '1234567' }, { totalInPaise: 1 }, { items: [{ dish: twoTeas.items[0]!.dish, quantity: 1 }] }, { items: [{ dish: samosa, quantity: 2 }] }]) assert.deepEqual(code(await place(asha, { ...twoTeas, ...other }, 'k-81')), [422, 'key_reused']);
  assert.equal((await place(zoya, twoTeas, 'k-81')).status, 201); // her own key, by chance the same one
  assert.equal(await Order.countDocuments(), 2);

  // The café has closed, and the order is over. The phone still gets its answer
  await set(asha, answers[0]!.body.id, 'cancelled');
  later(12 * 60);
  const late = await place(asha, twoTeas, 'k-81');
  assert.deepEqual([late.status, late.body], [201, { ...answers[0]!.body, status: 'cancelled' }]);
});

test('when saving fails for some other reason, nobody is told that they have an open order', async (t) => {
  const { asha, place, connection, errors } = await startCafe(t);
  await connection.db!.command({ collMod: 'orders', validator: { nobodyHasThis: true } });
  assert.deepEqual(code(await place(asha)), [500, 'internal_error']);
  assert.equal(errors.length, 1);
});

test('a retry with the dishes in another order is still the same order', async (t) => {
  const { asha, tea, samosa, twoTeas, place } = await startCafe(t);
  const items = [{ dish: tea, quantity: 2 }, { dish: samosa, quantity: 1 }];
  const first = await place(asha, { ...twoTeas, items, totalInPaise: 5500 }, 'k');
  assert.deepEqual((await place(asha, { ...twoTeas, items: items.toReversed(), totalInPaise: 5500 }, 'k')).body, first.body);
});

test('one open order each, even if five different ones arrive at once', async (t) => {
  const { asha, zoya, place, set, orderThatIs, Order } = await startCafe(t);
  const answers = await Promise.all(Array.from({ length: 5 }, () => place(asha)));
  assert.deepEqual(answers.map(({ status }) => status).sort(), [201, 409, 409, 409, 409]);
  assert.deepEqual([...new Set(answers.map(({ body }) => body.error?.code))].sort(), ['open_order', undefined]);
  assert.equal((await place(zoya)).status, 201);
  const { id } = answers.find(({ status }) => status === 201)!.body;
  await set(asha, id, 'cancelled');
  for (const status of STATUSES) {
    const old = await orderThatIs(status);
    const next = await place(asha);
    const isOver = !['placed', 'cooking', 'ready'].includes(status);
    assert.deepEqual(code(next), isOver ? [201, undefined] : [409, 'open_order'], status);
    await Order.updateMany({}, { $set: { status: 'cancelled' } });
    assert.ok(old);
  }
});

// The queries look first, so the indexes only matter in the worst millisecond. Here, we go around the queries
test('the database itself refuses a second open order, and a second order with the same key', async (t) => {
  const { connection } = await startAccounts(t);
  const names = (await connection.collection('orders').indexes()).map(({ name }) => name); // there before the first order
  assert.ok(names.includes('one_open_order') && names.includes('customer_1_key_1'), names.join());
  const Order = orderModel(connection);
  const save = (customer: string, key: string, status: string) => Order.collection.insertOne({ customer, key, status } as any);
  await save('asha', '1', 'placed');
  await save('zoya', '1', 'placed'); // somebody else may
  await save('asha', '2', 'cancelled');
  await assert.rejects(save('asha', '3', 'ready'), /one_open_order/);
  await assert.rejects(save('asha', '2', 'cancelled'), /customer_1_key_1/);
});

test('every way from one status to another, for staff and for the customer', async (t) => {
  const { asha, ravi, tea, set, orderThatIs, Order, clock } = await startCafe(t);
  // Put into the database directly. Walking there, step by step, is what the other tests do
  const insert = async (status: Status) => String((await Order.create({
    customer: asha.id, customerName: 'asha', phone: '1234567', note: '', key: 'k', status, items: [{ dish: tea, name: 'tea', priceInPaise: 1500, quantity: 1 }], totalInPaise: 1500, placedAt: clock.now, readyAt: status === 'ready' ? clock.now : null,
  }))._id);
  for (const person of ['staff', 'customer'] as const) {
    for (const from of STATUSES) {
      for (const [to, ways] of Object.entries(NEXT)) {
        const id = await insert(from);
        const allowed: readonly string[] = ways[person];
        const expected = allowed.length === 0 ? [403, 'not_allowed'] : from === to || (allowed.includes(from) && to !== 'not_collected') ? [200, undefined] : allowed.includes(from) ? [409, 'too_early'] : [409, 'wrong_status'];
        const res = await set(person === 'staff' ? ravi : asha, id, to);
        assert.deepEqual(code(res), expected, `${person}: ${from} → ${to}`);
        assert.equal((await Order.findById(id).lean())!.status, res.status === 200 ? to : from);
        await Order.deleteMany();
      }
    }
  }
  const id = await orderThatIs('placed');
  for (const status of ['placed', 'expired', 'eaten', 5, undefined]) assert.deepEqual(code(await ravi.patch(`/orders/${id}`, { status })), [400, 'invalid_order']);
  assert.deepEqual(code(await ravi.patch(`/orders/${id}`, { status: 'cooking', totalInPaise: 1 })), [400, 'invalid_order']);
  assert.match((await set(ravi, id, 'ready')).body.error.message, /the order is placed$/);
});

// Not derived from the table in the code: this is what the rules say
test('the table of statuses is the one in the rules', () => {
  assert.deepEqual(NEXT, {
    cooking: { staff: ['placed'], customer: [] },
    ready: { staff: ['cooking'], customer: [] },
    collected: { staff: ['ready', 'not_collected'], customer: [] },
    not_collected: { staff: ['ready'], customer: [] },
    cancelled: { staff: ['placed', 'cooking', 'ready'], customer: ['placed'] },
    refused: { staff: ['placed'], customer: [] },
  });
});

test('a double click changes nothing the second time', async (t) => {
  const { ravi, set, later, orderThatIs, changes } = await startCafe(t);
  const id = await orderThatIs('ready');
  const count = changes.length;
  const { body } = await ravi.get(`/orders/${id}`);
  later(3);
  assert.deepEqual((await set(ravi, id, 'ready')).body, body); // readyAt stays, too
  assert.equal(changes.length, count);
});

test('the kitchen accepts while the customer cancels: never both', async (t) => {
  const { asha, ravi, set, orderThatIs, Order } = await startCafe(t);
  for (let round = 0; round < 10; round++) {
    const id = await orderThatIs('placed');
    const answers = await Promise.all([set(asha, id, 'cancelled'), set(ravi, id, 'cooking')]);
    const { status } = (await Order.findById(id).lean())!;
    assert.deepEqual(answers.map(code), status === 'cancelled' ? [[200, undefined], [409, 'wrong_status']] : [[409, 'wrong_status'], [200, undefined]]);
    await Order.deleteMany();
  }
});

test('nobody accepts it for 15 minutes: expired, whoever asks first', async (t) => {
  const { asha, ravi, place, set, later, Order, zoya } = await startCafe(t);
  const { id } = (await place(asha)).body;
  later(14.99);
  assert.equal((await asha.get(`/orders/${id}`)).body.status, 'placed');
  later(0.01);
  assert.equal((await Order.findById(id).lean())!.status, 'placed'); // nobody has looked yet
  assert.deepEqual(code(await set(ravi, id, 'cooking')), [409, 'wrong_status']);
  const asks = [() => asha.get(`/orders/${id}`), async () => ({ body: (await asha.get('/orders')).body.orders[0] }), async () => ({ body: (await ravi.get('/orders?status=expired')).body.orders[0] })];
  for (const ask of asks) {
    await Order.updateOne({ _id: id }, { $set: { status: 'placed' } });
    assert.equal((await ask()).body.status, 'expired');
  }
  await Order.updateOne({ _id: id }, { $set: { status: 'placed' } });
  assert.equal((await place(asha)).status, 201); // and it isn't in the way of the next one
  const { id: accepted } = (await place(zoya)).body;
  await set(ravi, accepted, 'cooking');
  later(60);
  assert.equal((await zoya.get(`/orders/${accepted}`)).body.status, 'cooking');
});

test('not collected: after 30 minutes, and it can be put right', async (t) => {
  const { ravi, set, later, orderThatIs, asha, place } = await startCafe(t);
  const { id } = (await place(asha)).body;
  await set(ravi, id, 'cooking');
  later(45); // a slow day in the kitchen: only the time after that counts
  await set(ravi, id, 'ready');
  later(29.99);
  assert.deepEqual(code(await set(ravi, id, 'not_collected')), [409, 'too_early']);
  later(0.01);
  assert.equal((await set(ravi, id, 'not_collected')).body.status, 'not_collected');
  assert.equal((await place(asha)).status, 201);
  assert.equal((await set(ravi, id, 'collected')).body.status, 'collected'); // even though there's a new open order
});

test('twice not collected: no more ordering ahead, until Meera allows it', async (t) => {
  const { asha, zoya, ravi, meera, twoTeas, place, set, orderThatIs, changes, Order } = await startCafe(t);
  await orderThatIs('not_collected', zoya);
  await orderThatIs('not_collected');
  assert.deepEqual((await meera.get('/blocked-customers')).body, []);
  const second = await orderThatIs('not_collected');
  assert.deepEqual(code(await place(asha)), [403, 'ordering_blocked']);
  assert.deepEqual(code(await place(asha, { ...twoTeas, totalInPaise: 1 })), [403, 'ordering_blocked']); // no use in correcting the price
  assert.equal((await asha.get('/orders')).body.orders.length, 2);
  assert.equal((await place(zoya)).status, 201);

  await set(ravi, second, 'collected'); // she came after all
  const { id } = (await place(asha, twoTeas, 'after')).body;
  await set(asha, id, 'cancelled');
  await orderThatIs('not_collected');
  assert.deepEqual((await meera.get('/blocked-customers')).body, [{ id: asha.id, name: 'asha', notCollected: 2 }]);
  assert.equal((await place(asha, twoTeas, 'after')).status, 201); // a retry of an old one is still answered

  for (const person of [asha, ravi]) for (const res of [await person.get('/blocked-customers'), await person.delete(`/blocked-customers/${asha.id}`)]) assert.deepEqual([code(res), res.headers.get('cache-control')], [[403, 'not_allowed'], 'no-store']);
  for (const other of [zoya.id, nobody, 'x']) assert.deepEqual(code(await meera.delete(`/blocked-customers/${other}`)), [404, 'not_found']);
  assert.deepEqual(code(await place(asha)), [403, 'ordering_blocked']);
  assert.equal((await meera.delete(`/blocked-customers/${asha.id.toUpperCase()}`)).status, 204);
  assert.equal(changes.at(-1), `manager ${meera.id}: DELETE /blocked-customers/${asha.id}`);
  assert.deepEqual((await meera.get('/blocked-customers')).body, []);
  await orderThatIs('not_collected'); // from zero: one more doesn't matter yet
  assert.equal((await place(asha)).status, 201);
  assert.equal(await Order.countDocuments({ customer: zoya.id, status: 'not_collected', forgiven: false }), 1); // and Zoya's one still counts
});

test("somebody else's order does not exist", async (t) => {
  const { asha, zoya, ravi, browser, place, set, orderThatIs } = await startCafe(t);
  const id = await orderThatIs('placed');
  for (const unknown of [id, nobody, 'x']) {
    for (const res of [await zoya.get(`/orders/${unknown}`), await set(zoya, unknown, 'cancelled')]) assert.deepEqual(res.body, { error: { code: 'not_found', message: 'There is no order with this id' } });
  }
  assert.deepEqual((await zoya.get('/orders')).body, { orders: [], nextCursor: null });
  assert.deepEqual(code(await set(zoya, nobody, 'cooking')), [403, 'not_allowed']);
  for (const unknown of [nobody, 'x']) assert.deepEqual(code(await set(ravi, unknown, 'cooking')), [404, 'not_found']);
  for (const path of ['/Orders', '/orders/', `/orders/${id}/`, '/Blocked-Customers', '/blocked-customers/']) assert.deepEqual(code(await ravi.get(path)), [404, 'not_found'], path);
  for (const path of ['/orders', `/orders/${id}`, '/orders/x']) assert.equal((await ravi.get(path)).headers.get('cache-control'), 'no-store', path);
  const stranger = browser();
  for (const res of [await stranger.get('/orders'), await stranger.get(`/orders/${id}`), await stranger.post('/orders', {}), await stranger.patch(`/orders/${id}`, {})]) assert.deepEqual(code(res), [401, 'not_logged_in']);
  assert.equal((await asha.get(`/orders/${id}`)).body.status, 'placed');
  assert.equal((await place(ravi)).status, 201); // the cook is hungry, too
});

test('page by page, the newest first', async (t) => {
  const { asha, zoya, ravi, Order, place, tea } = await startCafe(t);
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 12, Math.floor(minute / 2))); // always two at the same moment
  await Order.insertMany(Array.from({ length: 25 }, (_, i) => ({
    customer: i % 5 === 0 ? zoya.id : asha.id, customerName: 'x', phone: '1234567', key: `old-${i}`, status: i % 2 ? 'collected' : 'cancelled',
    items: [{ dish: tea, name: 'tea', priceInPaise: 1, quantity: 1 }], totalInPaise: i + 1, placedAt: at(i),
  })));
  const all = async (person: typeof asha, query: string) => {
    const totals: number[][] = [];
    for (let cursor = ''; ;) {
      const { status, body } = await person.get(`/orders?${query}${cursor && `&cursor=${cursor}`}`);
      assert.equal(status, 200);
      totals.push(body.orders.map((order: any) => order.totalInPaise));
      if (!body.nextCursor) return totals;
      cursor = body.nextCursor;
      if (totals.length === 1) await place(zoya); // something new at the top doesn't move the rest
    }
  };
  const down = Array.from({ length: 25 }, (_, i) => 25 - i);
  assert.deepEqual((await all(ravi, 'limit=10')), [down.slice(0, 10), down.slice(10, 20), down.slice(20)]);
  assert.deepEqual((await all(asha, 'limit=7')).flat(), down.filter((n) => (n - 1) % 5 !== 0));
  assert.deepEqual((await all(asha, 'status=collected&limit=5')).map((page) => page.length), [5, 5]); // full to the brim, and no empty page after it
  assert.equal((await asha.get('/orders')).body.orders.length, 20);
  assert.equal((await ravi.get('/orders')).body.orders.length, 20);
  assert.equal((await ravi.get('/orders?limit=100')).body.orders.length, 26);
});

test('wrong filters and made-up cursors: 400', async (t) => {
  const { asha } = await startCafe(t);
  const pack = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const time = '2026-12-28T06:30:00.000Z';
  for (const query of ['limit=0', 'limit=101', 'limit=1.5', 'limit=', 'limit=5&limit=6', 'status=eaten', 'status[$ne]=placed', 'page=2', 'cursor=', 'cursor=x', `cursor=${pack({ $gt: '' })}`, `cursor=${pack([time])}`, `cursor=${pack(['yesterday', nobody])}`, `cursor=${pack([time, 'x'])}`, `cursor=${pack([time, { $ne: 1 }])}`, `cursor=${pack([time, nobody, 1])}`]) {
    assert.deepEqual(code(await asha.get(`/orders?${query}`)), [400, 'invalid_filter'], query);
  }
  assert.deepEqual((await asha.get(`/orders?cursor=${pack([time, nobody])}`)).body.orders, []);
});

test('Meera sets the hours, and orders are only taken inside them', async (t) => {
  const { asha, ravi, meera, browser, clock, place, set, orderThatIs, hours, changes, connection } = await startCafe(t);
  const open = everyDay(DAY_HOURS);
  assert.deepEqual((await browser().get('/opening-hours')).body, { ...open, openNow: true });
  for (const [person, answer] of [[browser(), [401, 'not_logged_in']], [asha, [403, 'not_allowed']], [ravi, [403, 'not_allowed']]] as const) assert.deepEqual(code(await person.put('/opening-hours', open)), answer);
  const mondayOff = { ...open, monday: null };
  const cooking = await orderThatIs('cooking');
  assert.deepEqual((await meera.put('/opening-hours', mondayOff)).body, { ...mondayOff, openNow: false });
  assert.equal(changes.at(-1), `manager ${meera.id}: PUT /opening-hours`);
  assert.equal(await connection.collection('settings').countDocuments(), 1);
  assert.equal((await set(ravi, cooking, 'ready')).status, 200); // what's in the pan gets finished
  assert.equal((await set(ravi, cooking, 'collected')).status, 200);
  assert.deepEqual(code(await place(asha)), [409, 'kitchen_closed']);
  clock.now = new Date('2026-12-29T06:30:00Z'); // Tuesday
  assert.equal((await place(asha)).status, 201);

  const wrong = 'must be a time, such as "09:00"';
  for (const [monday, message] of [['x', 'must be null, or have opens and closes, such as "09:00" and "21:00"'], [undefined, 'is missing'], [{ opens: '9:00', closes: '21:00' }, wrong], [{ opens: '09:00', closes: '24:00' }, wrong], [{ opens: '09:60', closes: '21:00' }, wrong], [{ opens: 9, closes: '21:00' }, wrong], [{ opens: '21:00', closes: '09:00' }, 'must open before it closes'], [{ opens: '09:00', closes: '09:00' }, 'must open before it closes']]) {
    assert.deepEqual((await meera.put('/opening-hours', { ...open, monday })).body.error.fields, { monday: message }, JSON.stringify(monday));
  }
  assert.deepEqual((await meera.put('/opening-hours', { ...open, openNow: true })).body.error.fields, { openNow: 'is not a field that can be sent' });
  assert.deepEqual(await hours.get(), { ...mondayOff, openNow: true });

  // Somebody has been in the database by hand
  const write = (week: unknown) => connection.collection('settings').updateOne({}, { $set: { week } });
  await write({ ...open, secret: 'x' });
  assert.deepEqual(await hours.get(), { ...open, openNow: true });
  for (const nonsense of [{}, null, 'x', { ...open, sunday: { opens: 9 } }]) {
    await write(nonsense);
    assert.deepEqual(await hours.get(), { ...everyDay(null), openNow: false });
  }
});

test('closed, until somebody has set the hours', async (t) => {
  const { hours, hire } = await startAccounts(t);
  assert.deepEqual(await hours.get(), { ...everyDay(null), openNow: false });
  const asha = await hire('customer', 'asha');
  assert.deepEqual(code(await asha.post('/orders', { items: [{ dish: 'x', quantity: 1 }], totalInPaise: 1, phone: '1234567' }, { 'idempotency-key': 'k' })), [409, 'kitchen_closed']);
});

test("the clock on the café's wall", () => {
  const week = { ...everyDay({ opens: '09:05', closes: '21:00' }), sunday: { opens: '00:00', closes: '01:00' } } as any;
  const open = (time: string, zone = 'Asia/Kolkata') => isOpen(week, new Date(time), zone);
  assert.deepEqual(['2026-12-28T03:34:59.999Z', '2026-12-28T03:35:00Z', '2026-12-28T15:29:59.999Z', '2026-12-28T15:30:00Z'].map((time) => open(time)), [false, true, true, false]);
  assert.equal(open('2026-12-26T19:00:00Z'), true); // in India, it's Sunday already, 00:30
  assert.equal(open('2026-12-26T19:00:00Z', 'UTC'), true); // Saturday, 19:00
  assert.equal(open('2026-12-27T12:00:00Z', 'UTC'), false);
  assert.equal(open('2026-07-01T07:05:00Z', 'Europe/Berlin'), true); // summer time: 09:05
  assert.equal(open('2026-12-02T07:05:00Z', 'Europe/Berlin'), false); //        winter: 08:05
});

// In all of these, something changes between two of our looks at the database. Each one went wrong in the review.
// Sending two requests at once and hoping isn't enough: here, the tests decide what happens when.
test('the same order twice, and in between, the tea runs out: never "ordered" and "sold out"', async (t) => {
  const { asha, twoTeas, tea, connection, hours, clock, Order, meera } = await startCafe(t);
  const user = { id: asha.id, name: 'asha', email: 'x', role: 'customer' as const };
  let looks = 0;
  const slowHours = { ...hours, async get() {
    if (++looks === 2) { // the second one gets this far only if it didn't wait for its turn
      await first;
      await meera.patch(`/dishes/${tea}`, { soldOut: true });
    }
    return hours.get();
  } };
  const orders = await createOrders({ connection, hours: slowHours, now: () => clock.now });
  const place = () => orders.place(user, 'k', { ...twoTeas, note: '' });
  const first = place();
  const answers = await Promise.all([first, place()]);
  assert.deepEqual(answers.map((answer) => 'order' in answer && answer.isNew), [true, false], JSON.stringify(answers));
  assert.equal(await Order.countDocuments(), 1);
});

test('the same order through two servers at once is still one order', async (t) => {
  const { asha, twoTeas, connection, hours, clock, Order } = await startCafe(t);
  const parts = { connection, hours, now: () => clock.now };
  const servers = await Promise.all([createOrders(parts), createOrders(parts), createOrders(parts)]);
  const user = { id: asha.id, name: 'asha', email: 'x', role: 'customer' as const };
  const input = { ...twoTeas, note: '' };
  for (let round = 0; round < 10; round++) {
    const answers = await Promise.all(servers.map((orders) => orders.place(user, 'k', input)));
    assert.deepEqual(answers.map((answer) => 'order' in answer && answer.order.id), Array(3).fill(String((await Order.findOne())!._id)));
    assert.equal(answers.filter((answer) => 'order' in answer && answer.isNew).length, 1);
    await Order.deleteMany();
  }
});

test('the second one is "not collected", while a new order is being saved: blocked is blocked', async (t) => {
  const { asha, ravi, place, set, later, orderThatIs, Order, connection, changes } = await startCafe(t);
  await orderThatIs('not_collected');
  const id = await orderThatIs('ready');
  later(30);
  const { Dish } = menuModels(connection);
  const find = Dish.find.bind(Dish);
  // "Blocked?" has been asked by now, and the order hasn't been saved yet
  const looking = t.mock.method(Dish, 'find', ((filter: object) => ({ lean: async () => {
    assert.equal((await set(ravi, id, 'not_collected')).status, 200);
    return find(filter).lean();
  } })) as any);
  assert.deepEqual(code(await place(asha)), [403, 'ordering_blocked']);
  assert.equal(looking.mock.callCount(), 1);
  assert.deepEqual((await Order.find().lean()).map(({ status }) => status), ['not_collected', 'not_collected']);
  assert.ok(!changes.at(-1)!.includes('POST'));
});

test('"ready" and "collected" at the same moment: nobody is told to wait for 30 minutes', async (t) => {
  const { ravi, set, orderThatIs, Order } = await startCafe(t);
  for (let round = 0; round < 40; round++) {
    const id = await orderThatIs('cooking');
    const [ready, collected] = await Promise.all([set(ravi, id, 'ready'), set(ravi, id, 'collected')]);
    assert.ok([undefined, 'wrong_status'].includes(collected.body.error?.code), JSON.stringify(collected.body));
    assert.equal(ready.status, 200);
    await Order.deleteMany();
  }
});

test('two managers allow the same customer again: it happens once', async (t) => {
  const { asha, meera, orderThatIs, orders, changes } = await startCafe(t);
  await orderThatIs('not_collected');
  await orderThatIs('not_collected');
  const answers = await Promise.all(Array.from({ length: 5 }, () => meera.delete(`/blocked-customers/${asha.id}`)));
  assert.ok(answers.some(({ status }) => status === 204));
  assert.equal(await orders.unblock(asha.id), false);
  assert.ok(changes.filter((line) => line.includes('blocked-customers')).length <= 2); // each of the two orders is forgiven once
});

test('the blocked customers are sorted by name', async (t) => {
  const { asha, zoya, meera, orderThatIs } = await startCafe(t);
  for (const person of [zoya, asha, zoya, asha]) await orderThatIs('not_collected', person);
  assert.deepEqual((await meera.get('/blocked-customers')).body.map(({ name }: any) => name), ['asha', 'zoya']);
});

test('whoever logs out while the order is still on its way, orders nothing', async (t) => {
  const { asha, ravi, meera, twoTeas, port, orderThatIs, Order, hours } = await startCafe(t);
  const id = await orderThatIs('placed', ravi);
  const week = await hours.get();
  const tries = [[asha, '/orders', 'POST', twoTeas], [ravi, `/orders/${id}`, 'PATCH', { status: 'cooking' }], [meera, '/opening-hours', 'PUT', everyDay(null)]] as const;
  for (const [person, path, method, body] of tries) {
    const request = await slowSender(port, path, method, body, person.jar.cookie.replace('session=', ''), ['Idempotency-Key: slow']);
    await new Promise((done) => setTimeout(done, 100)); // the guard at the front has let it in
    await person.post('/logout');
    assert.equal(await request.finish(), 401, path);
  }
  assert.deepEqual((await Order.find().lean()).map(({ status }) => status), ['placed']);
  assert.deepEqual(await hours.get(), week);
});

test('if the indexes cannot be built, the café does not start', async (t) => {
  const { connection } = freshDatabase(t);
  const now = () => new Date();
  const order = { customer: 1, key: 'k', status: 'placed' };
  await connection.collection('orders').insertMany([{ ...order }, { ...order }]);
  await assert.rejects(createOrders({ connection, now, hours: createHours({ connection, now, timeZone: 'UTC' }) }), /E11000/);
});
