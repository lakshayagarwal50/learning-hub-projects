// Meera changes the menu.
import http from 'node:http';
import net from 'node:net';
import { text as readAll } from 'node:stream/consumers';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { checkBody } from '../src/checks.ts';
import { dishChange, newDish } from '../src/menu/schemas.ts';
import { createMenuStore } from '../src/menu/store.ts';
import { COOK, GUEST, MANAGER, fill, freshDatabase, serve, slowSender, startCafe } from './helpers.ts';

const idli = { name: 'Idli', priceInPaise: 4000, vegetarian: true, category: 'snacks' };

test('adding a dish: 201, the whole dish, and its address', async (t) => {
  const { send } = await startCafe(t);
  const res = await send('/dishes', 'POST', idli);
  const { id, ...rest } = res.body;
  assert.equal(res.status, 201);
  assert.deepEqual(rest, { ...idli, description: '', soldOut: false, category: { slug: 'snacks', name: 'Snacks' }, photo: null });
  assert.equal(res.headers.get('location'), `/dishes/${id}`);
  assert.deepEqual((await send(`/dishes/${id}`)).body, res.body);

  const all = { ...idli, name: 'Vada', description: 'Crisp', soldOut: true, vegetarian: false, category: 'drinks' };
  const vada = (await send('/dishes', 'POST', all)).body;
  assert.deepEqual(vada, { ...all, id: vada.id, category: { slug: 'drinks', name: 'Drinks' }, photo: null });
});

test('changing a dish: only what was sent', async (t) => {
  const { send, dishes } = await startCafe(t);
  const path = `/dishes/${dishes[2]!._id}`; // chicken roll, sold out
  const before = (await send(path)).body;
  const changes: Record<string, unknown>[] = [
    { priceInPaise: 9500 }, { name: 'Chicken wrap' }, { description: 'Mild' }, { description: '' }, { vegetarian: true }, { soldOut: false }, { soldOut: true },
    { name: 'CHICKEN WRAP' }, //                      its own name, in capital letters
    { priceInPaise: 1, vegetarian: false },
  ];
  let expected = before;
  for (const change of changes) {
    expected = { ...expected, ...change };
    const res = await send(path, 'PATCH', change);
    assert.deepEqual([res.status, res.body], [200, expected], JSON.stringify(change));
    assert.deepEqual((await send(path)).body, expected);
  }
  const moved = await send(path, 'PATCH', { category: 'drinks' });
  assert.deepEqual(moved.body, { ...expected, category: { slug: 'drinks', name: 'Drinks' } });
});

test('taking a dish away: 204, and then it is gone', async (t) => {
  const { send, dishes } = await startCafe(t);
  const path = `/dishes/${dishes[0]!._id}`;
  const res = await send(path, 'DELETE');
  assert.deepEqual([res.status, res.text], [204, '']);
  assert.equal((await send(path)).status, 404);
  assert.equal((await send(path, 'DELETE')).status, 404);
  assert.equal((await send('/dishes')).body.length, 3);
});

test('the limits are exactly where the rules say', async (t) => {
  const { send } = await startCafe(t);
  const fine: Record<string, unknown>[] = [
    { name: 'x'.repeat(80) }, { name: `${'😀'.repeat(79)}1` }, { name: `  ${'y'.repeat(80)}  ` }, { name: '7' }, { name: 'चाय' },
    { description: 'x'.repeat(300) }, { description: '😀'.repeat(300) }, { priceInPaise: 1 }, { priceInPaise: 1_000_000 },
  ];
  for (const [i, change] of fine.entries()) {
    const res = await send('/dishes', 'POST', { ...idli, name: `idli ${i}`, ...change });
    assert.equal(res.status, 201, JSON.stringify(change));
  }
});

test('text is tidied up: trimmed, and é is one character', async (t) => {
  const { send, Dish } = await startCafe(t);
  const res = await send('/dishes', 'POST', { ...idli, name: '  Frappe\u0301 ', description: ' cold\n' });
  assert.deepEqual([res.body.name, res.body.description], ['Frapp\u00e9', 'cold']);
  assert.equal((await Dish.findById(res.body.id).lean())!.name, 'Frapp\u00e9');
});

test('what the check returns is clean already, before the database tidies up again', () => {
  const sent = { ...idli, name: '  Frappe\u0301 ', category: 'drinks' };
  assert.deepEqual(checkBody(newDish, sent, 'x'), { ...sent, name: 'Frapp\u00e9', description: '', soldOut: false });
  assert.deepEqual(checkBody(dishChange, { description: ' x ' }, 'x'), { description: 'x' }); // and nothing is filled in
});

// Each of these is wrong in exactly one field, whether it's a new dish or a change.
const WRONG: [string, unknown, RegExp][] = [
  ['name', '', /empty/], ['name', '   ', /empty/], ['name', 'x'.repeat(81), /80/], ['name', 5, /text/], ['name', null, /text/], ['name', '\u200b', /letter/], ['name', '...', /letter/],
  ['name', 'a\nb', /control/], ['name', 'a\u0000b', /control/], ['name', 'a\ud800', /emoji/],
  ['description', 'x'.repeat(301), /300/], ['description', null, /text/], ['description', 'a\tb', /control/], ['description', 'a\ud800', /emoji/],
  ['priceInPaise', 0, /at least 1/], ['priceInPaise', -5, /at least 1/], ['priceInPaise', 1_000_001, /1000000/], ['priceInPaise', 25.5, /whole number/],
  ['priceInPaise', '4000', /whole number/], ['priceInPaise', null, /whole number/], ['priceInPaise', 1e300, /./],
  ['vegetarian', 'no', /true or false/], ['vegetarian', 'false', /true or false/], ['vegetarian', 0, /true or false/], ['vegetarian', null, /true or false/],
  ['soldOut', 1, /true or false/], ['soldOut', null, /true or false/],
  ['category', 'pizza', /no such category/], ['category', '', /no such category/], ['category', 'Snacks', /no such category/], ['category', null, /text/],
  ['category', { $ne: 'x' }, /text/], ['category', { slug: 'snacks' }, /text/],
  ['price', 40, /not a field/], ['id', '0'.repeat(24), /not a field/], ['_id', 'x', /not a field/], ['$set', { name: 'x' }, /not a field/], ['constructor', 1, /not a field/],
];

test('wrong fields, in a new dish and in a change: 400, and it says which one and why', async (t) => {
  const { send, dishes, errors } = await startCafe(t);
  const path = `/dishes/${dishes[1]!._id}`;
  const before = (await send('/dishes')).body;
  for (const [field, value, reason] of WRONG) {
    for (const res of [await send('/dishes', 'POST', { ...idli, [field]: value }), await send(path, 'PATCH', { [field]: value })]) {
      const what = `${field}: ${JSON.stringify(value)}`;
      assert.deepEqual([res.status, res.body.error.code, res.body.error.message], [400, 'invalid_dish', '1 field is wrong'], what);
      assert.deepEqual(Object.keys(res.body.error.fields), [field], what);
      assert.match(res.body.error.fields[field], reason, what);
    }
  }
  assert.deepEqual((await send('/dishes')).body, before); // nothing has got in
  assert.deepEqual(errors, []);
});

test('all wrong fields at once, one message each', async (t) => {
  const { send } = await startCafe(t);
  assert.deepEqual((await send('/dishes', 'POST', {})).body.error, {
    code: 'invalid_dish', message: '4 fields are wrong',
    fields: { name: 'is missing', priceInPaise: 'is missing', vegetarian: 'is missing', category: 'is missing' },
  });
  const many = (await send('/dishes', 'POST', { ...idli, name: '', priceInPaise: 2.5, price: 1, colour: 'red' })).body.error;
  assert.deepEqual(Object.keys(many.fields).sort(), ['colour', 'name', 'price', 'priceInPaise']);
  assert.equal(many.fields.name, 'must not be empty'); // the first problem, not the last
});

test('a body that is not a dish at all', async (t) => {
  const { send, dishes } = await startCafe(t);
  const path = `/dishes/${dishes[1]!._id}`;
  for (const body of [[], [idli], null, 5, 'dish', true]) {
    for (const [to, method] of [['/dishes', 'POST'], [path, 'PATCH']] as const) {
      const res = await send(to, method, body);
      assert.deepEqual([res.status, res.body], [400, { error: { code: 'invalid_dish', message: 'The body must be an object' } }]);
    }
  }
  assert.deepEqual((await send(path, 'PATCH', {})).body, { error: { code: 'invalid_dish', message: 'Send at least one field' } });
});

test('a field called __proto__ is reported like any other', async (t) => {
  const { raw } = await rawCafe(t);
  const res = await raw({ body: `{"name":"x","priceInPaise":1,"vegetarian":true,"category":"snacks","__proto__":{"soldOut":true}}` });
  assert.equal(res.status, 400);
  assert.match(res.text, /"fields":\{"__proto__":"is not a field/);
});

test('a name that is taken: 409, whatever the capital letters', async (t) => {
  const { send, dishes } = await startCafe(t);
  for (const [path, method, body] of [
    ['/dishes', 'POST', { ...idli, name: ' SAMOSA ' }],
    [`/dishes/${dishes[0]!._id}`, 'PATCH', { name: 'Samosa' }],
  ] as const) {
    const res = await send(path, method, body);
    assert.deepEqual([res.status, res.body.error.code], [409, 'name_taken']);
  }
});

test('the same dish added five times at the same moment: one 201, four 409', async (t) => {
  const { send } = await startCafe(t);
  const answers = await Promise.all(Array.from({ length: 5 }, () => send('/dishes', 'POST', idli)));
  assert.deepEqual(answers.map((res) => res.status).sort(), [201, 409, 409, 409, 409]);
});

test('two changes of different fields at the same moment: both are kept', async (t) => {
  const { send, dishes } = await startCafe(t);
  const path = `/dishes/${dishes[1]!._id}`;
  for (let i = 1; i <= 10; i++) {
    await Promise.all([send(path, 'PATCH', { priceInPaise: 1000 + i }), send(path, 'PATCH', { description: `No. ${i}` })]);
    const { priceInPaise, description } = (await send(path)).body;
    assert.deepEqual([priceInPaise, description], [1000 + i, `No. ${i}`]);
  }
});

test('no such dish: 404. But a wrong body comes first', async (t) => {
  const { send } = await startCafe(t);
  for (const id of ['0'.repeat(24), 'abc', '1']) {
    assert.equal((await send(`/dishes/${id}`, 'PATCH', { soldOut: true })).body.error.code, 'not_found');
    assert.equal((await send(`/dishes/${id}`, 'DELETE')).body.error.code, 'not_found');
    assert.equal((await send(`/dishes/${id}`, 'PATCH', { price: 1 })).body.error.code, 'invalid_dish');
    assert.equal((await send(`/dishes/${id}`, 'PATCH', { category: 'pizza' })).body.error.code, 'invalid_dish');
  }
});

test('only a manager changes the menu. For the others, nothing changes, and nothing is given away', async (t) => {
  const { send, dishes, raw, changes } = await rawCafe(t);
  const path = `/dishes/${dishes[1]!._id}`;
  const before = (await send('/dishes')).body;
  for (const [session, answer] of [[null, [401, 'not_logged_in']], ['wrong', [401, 'not_logged_in']], ['', [401, 'not_logged_in']], [GUEST, [403, 'not_allowed']], [COOK, [403, 'not_allowed']]] as const) {
    // a good request, a dish that doesn't exist, and a wrong body: always the same answer
    for (const [to, method, body] of [['/dishes', 'POST', idli], ['/dishes', 'POST', {}], [path, 'DELETE'], ['/dishes/abc', 'DELETE'], [path, 'PATCH', { priceInPaise: 1 }]] as const) {
      const res = await send(to, method, body, session);
      assert.deepEqual([res.status, res.body.error.code], answer, `${session} ${method}`);
    }
    if (session !== COOK) assert.deepEqual([(await send(path, 'PATCH', { soldOut: true }, session)).status, (await send('/dishes/abc', 'PATCH', {}, session)).status], [answer[0], answer[0]]);
  }
  // Nobody even looks at the body: not at broken JSON, a wrong type, or 50 KB
  for (const [session, status] of [['wrong', 401], [GUEST, 403], [COOK, 403]] as const) {
    for (const request of [{ body: '{"name":' }, { headers: { 'content-type': 'text/plain' } }, { body: 'x'.repeat(50_000) }]) {
      assert.equal((await raw({ ...request, headers: { ...request.headers, cookie: `session=${session}` } })).status, status);
    }
  }
  assert.deepEqual((await send('/dishes')).body, before);
  assert.deepEqual(changes, []);
});

test('the cook may say that something has run out, or is back, and nothing else', async (t) => {
  const { send, dishes } = await startCafe(t);
  const path = `/dishes/${dishes[1]!._id}`;
  const before = (await send(path)).body;
  for (const soldOut of [true, false]) assert.deepEqual((await send(path, 'PATCH', { soldOut }, COOK)).body, { ...before, soldOut });
  const both = await send(path, 'PATCH', { soldOut: true, priceInPaise: 1, name: 'x' }, COOK);
  const only = 'can only be changed by a manager';
  assert.deepEqual([both.status, both.body.error.code, both.body.error.fields], [403, 'not_allowed', { name: only, priceInPaise: only }]);
  assert.deepEqual((await send(path)).body, before); // not even the part that was allowed
  for (const wrong of [{ soldOut: 'no' }, { priceInPaise: -1 }]) assert.equal((await send(path, 'PATCH', wrong, COOK)).status, 400);
  assert.equal((await send(`/dishes/${'0'.repeat(24)}`, 'PATCH', { soldOut: true }, COOK)).status, 404);
});

test('the log says who has changed what, and only if it worked', async (t) => {
  const { send, dishes, changes } = await startCafe(t);
  const path = `/dishes/${dishes[1]!._id}`;
  const { id } = (await send('/dishes', 'POST', idli)).body;
  await send('/dishes', 'POST', idli); // 409
  await send(path);
  await send(`${path}?x=1`, 'PATCH', { soldOut: true }, COOK);
  await send(path, 'PATCH', { priceInPaise: 1 }, COOK); // 403
  await send(path.toUpperCase().replace('/DISHES', '/dishes'), 'PATCH', { soldOut: false }, COOK);
  await send(path.toUpperCase().replace('/DISHES', '/dishes'), 'DELETE');
  assert.deepEqual(changes, [`manager m1: POST /dishes/${id}`, `staff s1: PATCH ${path}`, `staff s1: PATCH ${path}`, `manager m1: DELETE ${path}`]);
});

test('whoever hangs up before the answer is in the log all the same', async (t) => {
  const { connection } = freshDatabase(t);
  const { dishes } = await fill(connection);
  const store = await createMenuStore(connection);
  const path = `/dishes/${dishes[1]!._id}`;
  const gone = Promise.withResolvers<void>();
  // the answer isn't sent until the visitor has gone
  const { port, changes, errors } = await serve(t, { menu: { ...store, updateDish: async (...args) => { const saved = await store.updateDish(...args); await gone.promise; return saved; } } });
  await (await slowSender(port, path, 'PATCH', { priceInPaise: 1 }, MANAGER)).hangUpAfterSending();
  await wait(100);
  gone.resolve();
  await wait(50);
  assert.deepEqual([changes, errors], [[`manager m1: PATCH ${path}`], []]);
  assert.equal((await store.getDish(String(dishes[1]!._id)))!.priceInPaise, 1);
});

test('bodies that cannot be read', async (t) => {
  const { raw, errors } = await rawCafe(t);
  const cases: [Parameters<typeof raw>[0], number, string][] = [
    [{ headers: { 'content-type': 'text/plain' } }, 415, 'unsupported_media_type'],
    [{ headers: { 'content-type': 'application/json; charset=latin1' } }, 415, 'unsupported_media_type'],
    [{ headers: { 'content-encoding': 'gzip' } }, 415, 'unsupported_media_type'],
    [{ headers: { 'content-type': 'application/json; charset=utf-16le' }, body: Buffer.from('{}', 'utf16le') }, 415, 'unsupported_media_type'],
    [{ body: Buffer.from(JSON.stringify({ ...idli, name: 'Caf\u00e9' }), 'latin1') }, 415, 'unsupported_media_type'], // says nothing, and isn't UTF-8
    [{ body: '' }, 400, 'invalid_json'],
    [{ body: '', chunked: true }, 400, 'invalid_json'],
    [{ body: '', headers: { 'content-type': 'text/plain' }, chunked: true }, 415, 'unsupported_media_type'],
    [{ body: '{"name":' }, 400, 'invalid_json'],
    [{ body: `"${'x'.repeat(10 * 1024 - 1)}"` }, 413, 'body_too_large'], //        10 KB and one byte
    [{ body: `"${'x'.repeat(10 * 1024 - 2)}"` }, 400, 'invalid_dish'], //          exactly 10 KB
    [{ body: `"${'x'.repeat(10 * 1024 - 1)}"`, chunked: true }, 413, 'body_too_large'],
  ];
  for (const [request, status, code] of cases) {
    const res = await raw(request);
    assert.deepEqual([res.status, JSON.parse(res.text).error.code], [status, code], JSON.stringify(request).slice(0, 80));
  }
  assert.deepEqual(errors, []);
});

test('a body that says it is too large gets its answer at once', async (t) => {
  const { port } = await rawCafe(t);
  const req = http.request({ port, path: '/dishes', method: 'POST', headers: { cookie: `session=${MANAGER}`, 'content-type': 'application/json', 'content-length': 50_000 } });
  t.after(() => req.destroy());
  req.on('error', () => {});
  req.write('{'); // and the rest never comes
  const [res] = await once(req, 'response');
  assert.equal(res.statusCode, 413);
});

test('no body at all: it says so', async (t) => {
  const { port, dishes } = await startCafe(t);
  for (const [method, path] of [['POST', '/dishes'], ['PATCH', `/dishes/${dishes[0]!._id}`]] as const) {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { cookie: `session=${MANAGER}` } });
    assert.deepEqual([res.status, await res.json()], [400, { error: { code: 'invalid_json', message: 'The body is empty' } }]);
  }
  // curl -X POST sends no Content-Length at all. Node's own client always does, so we write this one by hand.
  const line = net.connect(port, '127.0.0.1');
  line.end(`POST /dishes HTTP/1.1\r\nHost: x\r\nConnection: close\r\nCookie: session=${MANAGER}\r\nContent-Type: application/json\r\n\r\n`);
  assert.match(await readAll(line), /^HTTP\/1\.1 400 [^]*The body is empty/);
});

test('the connection can be used again after a refused body', async (t) => {
  const { port, send } = await startCafe(t);
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => agent.destroy());
  const ports = new Set<number>();
  for (const [key, size, status] of [['wrong', 5_000, 401], [MANAGER, 50_000, 413], [MANAGER, 5_000, 400], [MANAGER, 0, 400]] as const) {
    const req = http.request({ agent, port, path: '/dishes', method: 'POST', headers: { cookie: `session=${key}`, 'content-type': 'application/json' } });
    req.end('x'.repeat(size));
    const [res] = await once(req, 'response');
    assert.equal(res.statusCode, status);
    ports.add(req.socket!.localPort!);
    res.resume();
    await once(res, 'close');
  }
  assert.equal(ports.size, 1);
  assert.equal((await send('/health')).status, 200);
});

test('a visitor who hangs up in the middle is no bug of ours', async (t) => {
  const { port, send, errors } = await startCafe(t);
  const req = http.request({ port, path: '/dishes', method: 'POST', headers: { cookie: `session=${MANAGER}`, 'content-type': 'application/json', 'content-length': 100 } });
  req.on('error', () => {});
  req.write('{"name":');
  await new Promise((done) => setTimeout(done, 100));
  req.destroy();
  await new Promise((done) => setTimeout(done, 100));
  assert.equal((await send('/dishes')).body.length, 4);
  assert.deepEqual(errors, []);
});

// For requests that fetch would tidy up.
async function rawCafe(t: TestContext) {
  const cafe = await startCafe(t);
  const raw = async ({ body = JSON.stringify(idli), headers = {}, chunked = false }: { body?: string | Buffer; headers?: Record<string, string>; chunked?: boolean }) => {
    const req = http.request({ port: cafe.port, path: '/dishes', method: 'POST', headers: {
      cookie: `session=${MANAGER}`, 'content-type': 'application/json', ...(!chunked && { 'content-length': Buffer.byteLength(body) }), ...headers,
    } });
    if (chunked) req.flushHeaders(); // sent before the size is known, so Node sends the body in chunks
    req.end(body);
    const [res] = await once(req, 'response');
    let text = '';
    for await (const chunk of res) text += chunk;
    return { status: res.statusCode as number, text };
  };
  return { ...cafe, raw };
}
