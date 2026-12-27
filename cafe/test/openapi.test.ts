// The API's description of itself. Is it true?
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apiDescription } from '../src/openapi.ts';
import { KEY, startCafe } from './helpers.ts';

type Operation = { operationId: string; security?: unknown; responses: Record<string, { content?: { 'application/json': { schema: any } } }> };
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
    const res = await send(path.replace('{id}', String(dishes[0]!._id)), 'PUT'); // nowhere allowed
    assert.deepEqual(res.headers.get('allow')!.split(', ').filter((method) => method !== 'HEAD').sort(), described.sort(), path);
  }
});

test('it says which requests need the key', async (t) => {
  const { send, dishes } = await startCafe(t);
  for (const { path, method, security, responses } of operations) {
    const { status } = await send(path.replace('{id}', String(dishes[0]!._id)), method, undefined, null);
    assert.equal(status === 401, security !== undefined, `${method} ${path}`);
    assert.ok(responses[String(status)], `${method} ${path}: ${status} is not described`);
  }
});

test('every status that is described can really happen, and the other way round', async (t) => {
  const { send, port, dishes } = await startCafe(t);
  const [first, second] = dishes.map((dish) => `/dishes/${dish._id}`);
  const idli = { name: 'Idli', priceInPaise: 4000, vegetarian: true, category: 'snacks' };
  const big = { name: 'x'.repeat(11_000) };
  const text = (path: string, method: string) =>
    fetch(`http://127.0.0.1:${port}${path}`, { method, body: 'x', headers: { authorization: `Bearer ${KEY}`, 'content-type': 'text/plain' } });
  const none = `/dishes/${'0'.repeat(24)}`;
  const unreadable = '/dishes/%E0%A4%A';
  const provoked: Record<string, (() => Promise<{ status: number; headers: Headers }>)[]> = {
    listDishes: [() => send('/dishes'), () => send('/dishes?x=1')],
    createDish: [() => send('/dishes', 'POST', idli), () => send('/dishes', 'POST', idli), () => send('/dishes', 'POST', {}), () => send('/dishes', 'POST', big),
      () => send('/dishes', 'POST', idli, null), () => text('/dishes', 'POST')],
    getDish: [() => send(first!), () => send(none), () => send(unreadable)],
    updateDish: [() => send(first!, 'PATCH', { soldOut: true }), () => send(first!, 'PATCH', { name: 'samosa' }), () => send(none, 'PATCH', { soldOut: true }), () => send(first!, 'PATCH', {}),
      () => send(first!, 'PATCH', big), () => send(first!, 'PATCH', {}, null), () => text(first!, 'PATCH')],
    deleteDish: [() => send(second!, 'DELETE'), () => send(second!, 'DELETE'), () => send(unreadable, 'DELETE'), () => send(second!, 'DELETE', undefined, null)],
    listCategories: [() => send('/categories')],
    health: [() => send('/health')],
    describeApi: [() => send('/openapi.json')],
  };
  const elsewhere = ['403', '500', '503']; // no key set, a bug, no database: other tests show these
  for (const { operationId, security, responses } of operations) {
    const seen = new Set<string>();
    for (const ask of provoked[operationId]!) {
      const { status, headers } = await ask();
      seen.add(String(status));
      for (const name of Object.keys((responses[String(status)] as any)?.headers ?? {})) assert.ok(headers.get(name), `${operationId} ${status}: ${name}`);
      if (status === 201) assert.ok((responses['201'] as any).headers.Location);
    }
    assert.deepEqual(Object.keys(responses).filter((status) => !elsewhere.includes(status)), [...seen].sort(), operationId);
    assert.equal('403' in responses, security !== undefined, operationId);
    assert.deepEqual(['500', '503'].filter((status) => status in responses), /health|describeApi/.test(operationId) ? [] : ['500', '503'], operationId);
  }
});

test('real answers have exactly the described fields', async (t) => {
  const { send, dishes } = await startCafe(t);
  const fieldsOf = (name: string) => Object.keys(schemas[name].properties).sort();
  const has = (value: object, name: string) => assert.deepEqual(Object.keys(value).sort(), fieldsOf(name), name);
  const [first] = (await send('/dishes')).body;
  has(first, 'Dish');
  has(first.category, 'Category');
  const idli = { name: 'Idli', priceInPaise: 4000, vegetarian: true, category: 'snacks' };
  has((await send('/dishes', 'POST', idli)).body, 'Dish');
  has((await send(`/dishes/${dishes[0]!._id}`, 'PATCH', { soldOut: true })).body, 'Dish');
  const { error } = (await send('/dishes', 'POST', {})).body;
  assert.deepEqual(Object.keys(error).sort(), Object.keys(schemas.Error.properties.error.properties).sort());
});

test('fields, limits and filters are the ones in the rules', () => {
  const { name, description, priceInPaise } = schemas.NewDish.properties;
  assert.deepEqual([name.minLength, name.maxLength, description.maxLength, priceInPaise.type, priceInPaise.minimum, priceInPaise.maximum], [1, 80, 300, 'integer', 1, 1_000_000]);
  assert.deepEqual(schemas.NewDish.required, ['name', 'priceInPaise', 'vegetarian', 'category']);
  assert.equal(schemas.NewDish.additionalProperties, false);
  assert.equal(schemas.DishChange.required, undefined);
  assert.equal(schemas.DishChange.minProperties, 1);
  assert.doesNotMatch(JSON.stringify(schemas.DishChange), /default/); // a change has no defaults
  assert.ok(schemas.Dish.properties.category.anyOf.some((kind: any) => kind.type === 'null')); // its category may be gone
  assert.equal(schemas.Dish.additionalProperties, undefined); // there's room for new fields
  assert.deepEqual(apiDescription.paths['/dishes'].get.parameters.map((filter) => filter.name), ['vegetarian', 'soldOut', 'category', 'search']);
});
