// The menu, as a visitor sees it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMenuStore } from '../src/menu/store.ts';
import { brokenMenu, freshDatabase, serve, startCafe } from './helpers.ts';

const names = (res: { body: { name: string }[] }) => res.body.map((dish) => dish.name);

test('the whole menu: by category, then by name, sold-out dishes included', async (t) => {
  const { send } = await startCafe(t);
  const res = await send('/dishes');
  assert.equal(res.status, 200);
  assert.deepEqual(names(res), ['chicken roll', 'Paneer roll', 'samosa', 'tea']);
});

test('a dish has exactly the promised fields', async (t) => {
  const { send, dishes } = await startCafe(t);
  const samosa = {
    id: String(dishes[1]!._id), name: 'samosa', description: 'With potato', priceInPaise: 2500,
    vegetarian: true, soldOut: false, category: { slug: 'snacks', name: 'Snacks' }, photo: null,
  };
  assert.match(samosa.id, /^[0-9a-f]{24}$/);
  assert.deepEqual((await send('/dishes')).body[2], samosa);
  assert.deepEqual((await send(`/dishes/${samosa.id}`)).body, samosa);
});

test('fields that somebody else has stored do not get out', async (t) => {
  const { send, Dish, Category } = await startCafe(t);
  await Dish.collection.updateMany({}, { $set: { costInPaise: 700 } });
  await Category.collection.updateMany({}, { $set: { secret: 'x' } });
  for (const path of ['/dishes', '/categories']) assert.doesNotMatch((await send(path)).text, /cost|secret|_id|__v|position/);
});

test('categories, in the order of the menu', async (t) => {
  const { send } = await startCafe(t);
  assert.deepEqual((await send('/categories')).body, [{ slug: 'snacks', name: 'Snacks' }, { slug: 'drinks', name: 'Drinks' }]);
});

test('no dishes at all: an empty list', async (t) => {
  const { send } = await serve(t, { menu: await createMenuStore(freshDatabase(t).connection) });
  for (const path of ['/dishes', '/categories']) {
    const res = await send(path);
    assert.deepEqual([res.status, res.body], [200, []]);
  }
});

test('filters, alone and together', async (t) => {
  const { send } = await startCafe(t);
  const cases: [string, string[]][] = [
    ['vegetarian=true', ['Paneer roll', 'samosa', 'tea']],
    ['vegetarian=false', ['chicken roll']],
    ['soldOut=true', ['chicken roll', 'Paneer roll']],
    ['soldOut=false', ['samosa', 'tea']],
    ['category=snacks', ['chicken roll', 'Paneer roll', 'samosa']],
    ['category=drinks', ['tea']],
    ['category=snacks&vegetarian=true&soldOut=false', ['samosa']],
    ['category=drinks&search=roll', []],
    ['search=roll&vegetarian=true', ['Paneer roll']],
  ];
  for (const [query, expected] of cases) {
    const res = await send(`/dishes?${query}`);
    assert.equal(res.status, 200, query);
    assert.deepEqual(names(res), expected, query);
  }
});

test('search', async (t) => {
  const { send } = await startCafe(t);
  const cases: [string, string[]][] = [
    ['sam', ['samosa']], //                   a part of a word
    ['SAMOSA', ['samosa']],
    ['  samosa ', ['samosa']],
    ['roll chicken', ['chicken roll']], //    any order
    ['roll   spicy', ['chicken roll']], //    one word in the name, one in the description
    ['with', ['Paneer roll', 'samosa', 'tea']],
    ['chicken tea', []], //                   every word has to be there
    ['.*', []], //                            characters are taken literally
    ['(', ['tea']],
    ['100%', ['tea']],
    ['ginger. 100% (really)', ['tea']],
    ['café', ['Paneer roll']],
    ['cafe\u0301', ['Paneer roll']], //       é as two characters
    ['cafe', []],
    ['x'.repeat(50), []],
    ['😀'.repeat(50), []],
    ['e\u0301'.repeat(50), []], //           50 characters, not 100
  ];
  for (const [text, expected] of cases) {
    const res = await send(`/dishes?search=${encodeURIComponent(text)}`);
    assert.equal(res.status, 200, text);
    assert.deepEqual(names(res), expected, text);
  }
});

test('a name that was typed with a separate accent is found, too', async (t) => {
  const { send, Dish, drinks } = await startCafe(t);
  await Dish.create({ name: 'Frappe\u0301', priceInPaise: 1, vegetarian: true, category: drinks._id });
  assert.deepEqual(names(await send('/dishes?search=frapp%C3%A9')), ['Frapp\u00e9']);
});

test('filters that are wrong', async (t) => {
  const { send, errors } = await startCafe(t);
  const queries = [
    'vegetarain=true', 'vegetarian=yes', 'vegetarian=', 'vegetarian', 'vegetarian=TRUE', 'soldOut=1',
    'vegetarian=true&vegetarian=false', 'search=a&search=b', 'category=snacks&category=drinks',
    'vegetarian[$ne]=true', 'search[$regex]=.', '__proto__=1', 'constructor=1',
    'category=pizza', 'category=', 'category=Snacks',
    'search=', 'search=%20%20', 'search=a%00b', 'search=a%09b', 'search=a%7Fb', `search=${'x'.repeat(51)}`,
  ];
  for (const query of queries) {
    const res = await send(`/dishes?${query}`);
    assert.equal(res.status, 400, query);
    assert.equal(res.body.error.code, 'invalid_filter', query);
    assert.deepEqual(Object.keys(res.body), ['error']);
    assert.deepEqual(Object.keys(res.body.error), ['code', 'message']);
  }
  assert.deepEqual(errors, []); // the visitor's mistakes, not our bugs

  const messages = { // what helps the visitor to put it right
    'vegetarain=true': 'Unknown filter "vegetarain". Allowed: vegetarian, soldOut, category, search',
    'constructor=1': 'Unknown filter "constructor". Allowed: vegetarian, soldOut, category, search',
    'vegetarian=true&vegetarian=false': '"vegetarian" may only be there once',
    'vegetarian=yes': '"vegetarian" must be true or false',
    'search=%20': '"search" must not be empty',
  };
  for (const [query, message] of Object.entries(messages)) assert.equal((await send(`/dishes?${query}`)).body.error.message, message);
});

test('a dish whose category is gone: still there, at the end', async (t) => {
  const { send, Category, dishes } = await startCafe(t);
  await Category.deleteOne({ slug: 'snacks' });
  const res = await send('/dishes');
  assert.deepEqual(names(res), ['tea', 'chicken roll', 'Paneer roll', 'samosa']);
  assert.equal(res.body[3].category, null);
  assert.equal((await send(`/dishes/${dishes[1]!._id}`)).body.category, null);
});

test('what does not exist: 404', async (t) => {
  const { send, dishes } = await startCafe(t);
  const id = String(dishes[0]!._id);
  const paths = ['/', '/nothing', '/dishes/', '/Dishes', '/categories/', '/health/', '/HEALTH', '/Categories', `/dishes/${id}/`,
    '/dishes/abc', '/dishes/1', '/dishes/twelve-chars', `/dishes/${'0'.repeat(24)}`, `/dishes/${id.slice(1)}`];
  for (const path of paths) {
    const res = await send(path);
    assert.equal(res.status, 404, path);
    assert.equal(res.body.error.code, 'not_found', path);
  }
});

test('wrong methods, HEAD, and an address that cannot be read', async (t) => {
  const { send, dishes, errors } = await startCafe(t);
  const allowed = {
    '/health': 'GET, HEAD', '/openapi.json': 'GET, HEAD', '/categories': 'GET, HEAD',
    '/dishes': 'GET, HEAD, POST', [`/dishes/${dishes[0]!._id}`]: 'GET, HEAD, PATCH, DELETE',
  };
  for (const [path, allow] of Object.entries(allowed)) {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].filter((method) => !allow.includes(method))) {
      const res = await send(path, method);
      assert.equal(res.status, 405, `${method} ${path}`);
      assert.equal(res.body.error.code, 'method_not_allowed');
      assert.equal(res.headers.get('allow'), allow);
    }
    const head = await send(path, 'HEAD');
    assert.deepEqual([head.status, head.text], [200, '']);
  }
  const unreadable = await send('/dishes/%E0%A4%A');
  assert.deepEqual([unreadable.status, unreadable.body.error.code], [400, 'invalid_url']);
  assert.deepEqual(errors, []);
});

test('health, JSON everywhere, and no word about the framework', async (t) => {
  const { send } = await startCafe(t);
  assert.deepEqual((await send('/health')).body, { status: 'ok' });
  for (const path of ['/health', '/dishes', '/nothing', '/dishes?x=1']) {
    const { headers } = await send(path);
    assert.equal(headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(headers.get('x-powered-by'), null);
  }
});

test('a bug of ours: 500, details only in the log', async (t) => {
  const lookalikes = [new Error('secret'), Object.assign(new Error('secret'), { status: 418 }), new URIError('secret')];
  for (const bug of lookalikes) {
    const { send, errors } = await serve(t, { menu: brokenMenu(bug) });
    const tea = { name: 'tea', priceInPaise: 1, vegetarian: true, category: 'drinks' };
    const requests = [['/dishes'], ['/dishes/1'], ['/categories'], ['/dishes', 'POST', tea], ['/dishes/1', 'PATCH', tea], ['/dishes/1', 'DELETE']] as const;
    for (const [path, method, body] of requests) {
      const res = await send(path, method, body);
      assert.deepEqual([res.status, res.body.error.code], [500, 'internal_error']);
      assert.doesNotMatch(res.text, /secret/);
    }
    assert.deepEqual(errors, requests.map(() => bug));
  }
});
