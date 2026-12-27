// The API's description of itself. Is it true?
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { apiDescription } from '../src/openapi.ts';
import type { Google } from '../src/google/client.ts';
import { formWith, photoForm } from './pictures.ts';
import { ASHA, everyDay, fill, MANAGER, startAccounts } from './helpers.ts';

// A Google that believes everything: the code is the person's address
const google: Google = {
  loginUrl: async ({ state }) => `https://google.example/?state=${state}`,
  whoIs: async ({ code }) => ({ googleId: code, email: code, emailVerified: true, name: 'X' }),
};

// The café with a menu and with Asha and Meera, who are logged in
async function startCafe(t: TestContext) {
  const cafe = await startAccounts(t, { google });
  const { dishes } = await fill(cafe.connection);
  const user = await cafe.signUp();
  const asha = cafe.browser();
  await asha.logIn();
  const meera = await cafe.hire('manager', 'meera', MANAGER); // whom send() uses
  await cafe.hours.set(everyDay({ opens: '09:00', closes: '21:00' }) as any);
  return { ...cafe, dishes, user, asha, meera };
}

type Operation = { operationId: string; security?: Record<string, unknown>[]; responses: Record<string, { content?: { 'application/json': { schema: any } } }> };
const operations = Object.entries(apiDescription.paths).flatMap(([path, methods]) =>
  Object.entries(methods).filter(([method]) => method !== 'parameters').map(([method, operation]) => ({ path, method: method.toUpperCase(), ...operation as unknown as Operation })));
const schemas: Record<string, any> = apiDescription.components.schemas;

test('it is served as JSON, and every $ref leads somewhere', async (t) => {
  const { send } = await startCafe(t);
  const res = await send('/openapi.json', 'GET', undefined, null);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, JSON.parse(JSON.stringify(apiDescription)));
  for (const [, name] of res.text.matchAll(/"#\/components\/schemas\/(\w+)"/g)) assert.ok(schemas[name!], name);
  assert.equal(new Set(operations.map((op) => op.operationId)).size, operations.length);
});

test('it lists exactly the methods that the server allows', async (t) => {
  const { send, dishes } = await startCafe(t);
  for (const path of Object.keys(apiDescription.paths)) {
    const described = operations.filter((op) => op.path === path).map((op) => op.method);
    const res = await send(path.replace('{id}', String(dishes[0]!._id)).replace('{name}', 'x'), 'REPORT'); // nowhere allowed
    assert.deepEqual(res.headers.get('allow')!.split(', ').filter((method) => method !== 'HEAD').sort(), described.sort(), path);
  }
});

test('it says which requests need a login, and which ones are counted', async (t) => {
  const { send, dishes } = await startCafe(t);
  for (const { path, method, security, responses } of operations) {
    const { status, body, headers } = await send(path.replace('{id}', String(dishes[0]!._id)).replace('{name}', 'x'), method, undefined, null);
    const { error } = body ?? {};
    assert.deepEqual(security?.map((kind) => Object.keys(kind)[0]), error?.code === 'not_logged_in' ? ['session'] : undefined, `${method} ${path}`);
    assert.ok(responses[String(status)], `${method} ${path}: ${status} is not described`);
    assert.equal('429' in responses, headers.has('ratelimit'), `${method} ${path}: is there a limit?`);
  }
});

test('every status that is described can really happen, and the other way round', async (t) => {
  const { send, port, dishes, asha, meera, user, browser, mailed, signUp, hire, clock } = await startCafe(t);
  const lata = await hire('customer', 'lata');
  const order = (more: object = {}, headers: Record<string, string> = {}) => lata.post('/orders', { items: [{ dish: String(dishes[0]!._id), quantity: 1 }], totalInPaise: 1500, phone: '1234567', ...more }, { 'idempotency-key': 'k', ...headers });
  const myOrder = async () => `/orders/${(await lata.get('/orders')).body.orders[0].id}`;
  const [first, second] = dishes.map((dish) => `/dishes/${dish._id}`);
  const idli = { name: 'Idli', priceInPaise: 4000, vegetarian: true, category: 'snacks' };
  const big = { name: 'x'.repeat(11_000) };
  const text = (path: string, method: string) =>
    fetch(`http://127.0.0.1:${port}${path}`, { method, body: 'x', headers: { cookie: `session=${MANAGER}`, 'content-type': 'text/plain' } });
  const foreign = { 'sec-fetch-site': 'cross-site' };
  const bad = (path: string) => [() => asha.post(path, {}), () => asha.post(path, big), () => asha.post(path, {}, { 'content-type': 'text/plain' }), () => asha.post(path, {}, foreign)];
  const visit = (path: string) => browser().get(path);
  const comeBack = async (email: string, visitor = browser()) => { // from Google
    const { headers } = await visitor.get('/login/google');
    const state = new URL(headers.get('location')!).searchParams.get('state');
    return visitor.get(`/login/google/callback?state=${state}&code=${email}`);
  };
  const connecting = async (email: string) => { // and there's an account with this address already
    if (email !== 'g@example.com') await signUp(email);
    const visitor = browser();
    await comeBack(email, visitor);
    return visitor;
  };
  const third = `/dishes/${dishes[2]!._id}`;
  const none = `/dishes/${'0'.repeat(24)}`;
  const unreadable = '/dishes/%E0%A4%A';
  const provoked: Record<string, (() => Promise<{ status: number; headers: Headers }>)[]> = {
    listDishes: [() => send('/dishes'), () => send('/dishes?x=1')],
    createDish: [() => send('/dishes', 'POST', idli), () => send('/dishes', 'POST', idli), () => send('/dishes', 'POST', {}), () => send('/dishes', 'POST', big),
      () => send('/dishes', 'POST', idli, null), () => text('/dishes', 'POST'), () => asha.post('/dishes', {}, foreign)],
    getDish: [() => send(first!), () => send(none), () => send(unreadable)],
    updateDish: [() => send(first!, 'PATCH', { soldOut: true }), () => send(first!, 'PATCH', { name: 'samosa' }), () => send(none, 'PATCH', { soldOut: true }), () => send(first!, 'PATCH', {}),
      () => send(first!, 'PATCH', big), () => send(first!, 'PATCH', {}, null), () => text(first!, 'PATCH'), async () => fetch(`http://127.0.0.1:${port}${first}`, { method: 'PATCH', headers: foreign })],
    deleteDish: [() => send(second!, 'DELETE'), () => send(second!, 'DELETE'), () => send(unreadable, 'DELETE'), () => send(second!, 'DELETE', undefined, null), () => asha.delete(second!, foreign)],
    listCategories: [() => send('/categories')],
    listStaff: [() => meera.get('/staff'), () => browser().get('/staff'), async () => { await asha.logIn(); return asha.get('/staff'); }],
    addColleague: [() => meera.post('/staff', { email: ASHA.email, role: 'staff' }), () => meera.post('/staff', { email: ASHA.email, role: 'staff' }), () => meera.post('/staff', { email: 'x@example.com', role: 'staff' }),
      () => meera.post('/staff', {}), () => meera.post('/staff', big), () => text('/staff', 'POST'), () => browser().post('/staff'), () => meera.post('/staff', {}, foreign)],
    changeRole: [() => meera.patch(`/staff/${user.id}`, { role: 'staff' }), () => meera.patch('/staff/x', { role: 'staff' }), () => meera.patch('/staff/x', {}), () => meera.patch('/staff/x', big),
      () => text('/staff/x', 'PATCH'), () => browser().patch('/staff/x'), () => meera.patch(`/staff/${meera.id}`, { role: 'staff' })],
    removeColleague: [() => meera.delete(`/staff/${user.id}`), () => meera.delete('/staff/x'), () => meera.delete('/staff/%E0%A4%A'), () => browser().delete('/staff/x'), () => meera.delete(`/staff/${meera.id}`)],
    signUp: [() => asha.post('/signup', { email: 'zoya@example.com' }), ...bad('/signup')],
    finishSignup: [async () => asha.post('/signup/finish', { token: await mailed(), name: 'Zoya', password: ASHA.password }), ...bad('/signup/finish')],
    logIn: [() => asha.logIn(), () => browser().logIn(ASHA.email, 'wrong'), ...bad('/login')],
    whoAmI: [async () => { await asha.logIn(); return asha.get('/me'); }, () => browser().get('/me')],
    changePassword: [() => asha.post('/me/password', { current: ASHA.password, password: ASHA.password }), () => browser().post('/me/password'), ...bad('/me/password')],
    requestReset: [() => asha.post('/password-reset', { email: ASHA.email }), ...bad('/password-reset')],
    finishReset: [async () => asha.post('/password-reset/finish', { token: await mailed(), password: ASHA.password }), ...bad('/password-reset/finish')],
    logOutEverywhere: [async () => { await asha.logIn(); return asha.delete('/me/sessions'); }, () => browser().delete('/me/sessions'), () => asha.delete('/me/sessions', foreign)],
    logOut: [async () => { await asha.logIn(); return asha.post('/logout'); }, () => asha.post('/logout', undefined, foreign)],
    getOpeningHours: [() => send('/opening-hours')],
    setOpeningHours: [() => meera.put('/opening-hours', everyDay({ opens: '09:00', closes: '21:00' })), () => meera.put('/opening-hours', {}), () => meera.put('/opening-hours', big), () => text('/opening-hours', 'PUT'), () => browser().put('/opening-hours'), () => lata.put('/opening-hours')],
    placeOrder: [async () => { await send(first!, 'PATCH', { soldOut: false }); return order(); }, () => order({ note: 'x' }), () => order({}, { 'idempotency-key': 'k2' }), () => order({ phone: 1 }), () => order({}, foreign), () => lata.post('/orders', big), () => text('/orders', 'POST'), () => browser().post('/orders')],
    listOrders: [() => lata.get('/orders'), () => lata.get('/orders?x=1'), () => browser().get('/orders')],
    getOrder: [async () => lata.get(await myOrder()), () => lata.get('/orders/x'), () => lata.get('/orders/%E0%A4%A'), () => browser().get('/orders/x')],
    changeOrder: [async () => lata.patch(await myOrder(), { status: 'cancelled' }), async () => meera.patch(await myOrder(), { status: 'ready' }), async () => lata.patch(await myOrder(), { status: 'ready' }), () => lata.patch('/orders/x', { status: 'cancelled' }),
      () => lata.patch('/orders/x', {}), () => lata.patch('/orders/x', big), () => text('/orders/x', 'PATCH'), () => browser().patch('/orders/x')],
    listBlockedCustomers: [() => meera.get('/blocked-customers'), () => lata.get('/blocked-customers'), () => browser().get('/blocked-customers')],
    unblockCustomer: [async () => {
      for (const key of ['a', 'b']) {
        const { id } = (await order({}, { 'idempotency-key': key })).body;
        for (const status of ['cooking', 'ready']) await meera.patch(`/orders/${id}`, { status });
        clock.now = new Date(clock.now.getTime() + 30 * 60_000);
        await meera.patch(`/orders/${id}`, { status: 'not_collected' });
      }
      return meera.delete(`/blocked-customers/${lata.id}`);
    }, () => meera.delete('/blocked-customers/x'), () => meera.delete('/blocked-customers/%E0%A4%A'), () => lata.delete('/blocked-customers/x'), () => browser().delete('/blocked-customers/x')],
    signInWithGoogle: [() => visit('/login/google')],
    backFromGoogle: [() => comeBack('new@example.com')],
    connectGoogle: [async () => { await signUp('g@example.com'); return (await connecting('g@example.com')).post('/login/google/connect', { password: ASHA.password }); },
      async () => (await connecting('g2@example.com')).post('/login/google/connect', { password: 'wrong' }), ...bad('/login/google/connect')],
    health: [() => send('/health')],
    ready: [() => send('/health/ready')],
    describeApi: [() => send('/openapi.json')],
    putPhoto: [async () => meera.put(`${third}/photo`, await photoForm()), () => meera.put(`${third}/photo`, new FormData()), async () => meera.put(`${none}/photo`, await photoForm()), () => browser().put(`${third}/photo`), async () => meera.put(`${third}/photo`, await photoForm(), foreign),
      () => meera.put(`${third}/photo`, {}), () => meera.put(`${third}/photo`, formWith(Buffer.alloc(11 * 1024 * 1024)))],
    getPhoto: [async () => fetch(`http://127.0.0.1:${port}${(await meera.put(`${third}/photo`, await photoForm())).body.photo}`), () => send('/photos/x'), () => send('/photos/%E0%A4%A')],
    deletePhoto: [() => meera.delete(`${third}/photo`), () => meera.delete(`${third}/photo`), () => meera.delete('/dishes/%E0%A4%A/photo'), () => browser().delete(`${third}/photo`), () => meera.delete(`${third}/photo`, foreign)],
  };
  const elsewhere = ['429', '500', '503']; // too many attempts, a bug, no database: other tests show these
  for (const { operationId, responses } of operations) {
    const seen = new Set<string>();
    for (const ask of provoked[operationId]!) {
      const { status, headers } = await ask();
      seen.add(String(status));
      for (const name of Object.keys((responses[String(status)] as any)?.headers ?? {})) assert.ok(headers.get(name), `${operationId} ${status}: ${name}`);
      if (operationId === 'createDish' && status === 201) assert.ok((responses['201'] as any).headers.Location);
    }
    assert.deepEqual(Object.keys(responses).filter((status) => !elsewhere.includes(status)), [...seen].sort(), operationId);
    assert.deepEqual(['500', '503'].filter((status) => status in responses), ['health', 'describeApi'].includes(operationId) ? [] : operationId === 'ready' ? ['503'] : operationId === 'getPhoto' ? ['500'] : ['500', '503'], operationId);
  }
});

test('real answers have exactly the described fields', async (t) => {
  const { send, dishes, asha, meera } = await startCafe(t);
  const fieldsOf = (name: string) => Object.keys(schemas[name].properties).sort();
  const has = (value: object, name: string) => assert.deepEqual(Object.keys(value).sort(), fieldsOf(name), name);
  const [first] = (await send('/dishes')).body;
  has(first, 'Dish');
  has((await asha.get('/me')).body, 'User');
  has(first.category, 'Category');
  has((await meera.get('/staff')).body[0], 'Colleague');
  const idli = { name: 'Idli', priceInPaise: 4000, vegetarian: true, category: 'snacks' };
  has((await send('/dishes', 'POST', idli)).body, 'Dish');
  has((await send(`/dishes/${dishes[0]!._id}`, 'PATCH', { soldOut: true })).body, 'Dish');
  has((await send('/opening-hours')).body, 'OpeningHours');
  const placed = (await asha.post('/orders', { items: [{ dish: String(dishes[1]!._id), quantity: 1 }], totalInPaise: 2500, phone: '1234567' }, { 'idempotency-key': 'k' })).body;
  has({ ...placed, customer: 0 }, 'Order'); // the customer isn't told their own number
  has((await meera.get(`/orders/${placed.id}`)).body, 'Order');
  has((await meera.get('/orders')).body, 'OrderPage');
  assert.deepEqual(Object.keys(placed.items[0]).sort(), Object.keys(schemas.Order.properties.items.items.properties).sort());
  const { error } = (await send('/dishes', 'POST', {})).body;
  assert.deepEqual(Object.keys(error).sort(), Object.keys(schemas.Error.properties.error.properties).sort());
});

test('fields, limits and filters are the ones in the rules', () => {
  const { password } = schemas.Reset.properties;
  assert.deepEqual([password.minLength, password.maxLength, schemas.EmailOnly.properties.email.format], [15, 200, 'email']);
  const { name, description, priceInPaise } = schemas.NewDish.properties;
  assert.deepEqual([name.minLength, name.maxLength, description.maxLength, priceInPaise.type, priceInPaise.minimum, priceInPaise.maximum], [1, 80, 300, 'integer', 1, 1_000_000]);
  assert.deepEqual(schemas.NewDish.required, ['name', 'priceInPaise', 'vegetarian', 'category']);
  assert.equal(schemas.NewDish.additionalProperties, false);
  assert.deepEqual([schemas.User.properties.role.enum, schemas.RoleChange.properties.role.enum], [['customer', 'staff', 'manager'], ['staff', 'manager']]);
  assert.equal(schemas.DishChange.required, undefined);
  assert.equal(schemas.DishChange.minProperties, 1);
  assert.doesNotMatch(JSON.stringify(schemas.DishChange), /default/); // a change has no defaults
  assert.ok(schemas.Dish.properties.category.anyOf.some((kind: any) => kind.type === 'null')); // its category may be gone
  assert.equal(schemas.Dish.additionalProperties, undefined); // there's room for new fields
  const { items, note } = schemas.NewOrder.properties;
  const { dish, quantity } = items.items.properties;
  assert.deepEqual([items.minItems, items.maxItems, quantity.minimum, quantity.maximum, note.maxLength, dish.type], [1, 20, 1, 20, 200, 'string']);
  assert.deepEqual(schemas.NewOrder.required, ['items', 'totalInPaise', 'phone']);
  assert.ok(!schemas.Order.required.includes('customer'));
  assert.deepEqual(schemas.StatusChange.properties.status.enum, ['cooking', 'ready', 'collected', 'not_collected', 'cancelled', 'refused']);
  assert.deepEqual(apiDescription.paths['/orders'].get.parameters.map((filter) => filter.name), ['status', 'limit', 'cursor']);
  assert.equal((apiDescription.paths['/orders'].get.parameters[1]!.schema as any).default, '20');
  const [key] = (apiDescription.paths['/orders'].post as any).parameters;
  assert.deepEqual([key.name, key.schema.maxLength, new RegExp(key.schema.pattern).test('two words')], ['Idempotency-Key', 100, false]);
  assert.deepEqual(apiDescription.paths['/dishes'].get.parameters.map((filter) => filter.name), ['vegetarian', 'soldOut', 'category', 'search']);
});
