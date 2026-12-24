import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';

test('a new list is empty', async (t) => {
  const { send } = await startApp(t);
  const res = await send('GET', '/tasks');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, []);
  assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
});

test('creating a task', async (t) => {
  const { send } = await startApp(t);
  const before = Date.now();
  const res = await send('POST', '/tasks', { title: '  buy milk  ' });

  assert.equal(res.status, 201);
  assert.equal(res.headers.get('location'), '/tasks/1');
  const { createdAt, ...rest } = res.body;
  assert.deepEqual(rest, { id: 1, title: 'buy milk', done: false });
  assert.equal(new Date(createdAt).toISOString(), createdAt);
  assert.ok(Date.parse(createdAt) >= before && Date.parse(createdAt) <= Date.now());

  assert.deepEqual((await send('GET', '/tasks/1')).body, res.body);
});

test('the list is in order, and can be filtered', async (t) => {
  const { send } = await startApp(t);
  for (const title of ['a', 'b', 'c']) await send('POST', '/tasks', { title });
  await send('PATCH', '/tasks/2', { done: true });

  const titles = async (path) => (await send('GET', path)).body.map((task) => task.title);
  assert.deepEqual(await titles('/tasks'), ['a', 'b', 'c']);
  assert.deepEqual(await titles('/tasks?done=true'), ['b']);
  assert.deepEqual(await titles('/tasks?done=false'), ['a', 'c']);

  for (const bad of ['yes', '', 'TRUE', '1']) {
    const res = await send('GET', `/tasks?done=${bad}`);
    assert.equal(res.status, 400, bad);
    assert.equal(res.body.error.code, 'invalid_filter');
  }
});

test('changing only what is sent', async (t) => {
  const { send } = await startApp(t);
  const { body: task } = await send('POST', '/tasks', { title: 'buy milk' });

  assert.deepEqual((await send('PATCH', '/tasks/1', { done: true })).body, { ...task, done: true });
  assert.deepEqual((await send('PATCH', '/tasks/1', { title: ' buy tea ' })).body, { ...task, done: true, title: 'buy tea' });
  const both = await send('PATCH', '/tasks/1', { title: 'sleep', done: false });
  assert.equal(both.status, 200);
  assert.deepEqual(both.body, { ...task, title: 'sleep' });
  assert.deepEqual((await send('GET', '/tasks/1')).body, both.body);
});

test('if one field is wrong, nothing is changed', async (t) => {
  const { send } = await startApp(t);
  const { body: task } = await send('POST', '/tasks', { title: 'buy milk' });
  assert.equal((await send('PATCH', '/tasks/1', { title: 'new', done: 'yes' })).status, 400);
  assert.deepEqual((await send('GET', '/tasks/1')).body, task);
});

test('deleting, and never using an id twice', async (t) => {
  const { send } = await startApp(t);
  await send('POST', '/tasks', { title: 'a' });
  const gone = await send('DELETE', '/tasks/1');
  assert.equal(gone.status, 204);
  assert.equal(gone.text, '');

  assert.equal((await send('DELETE', '/tasks/1')).status, 404);
  assert.equal((await send('GET', '/tasks/1')).status, 404);
  assert.equal((await send('PATCH', '/tasks/1', { done: true })).status, 404);
  assert.equal((await send('POST', '/tasks', { title: 'b' })).body.id, 2);
});

test('titles: the limits', async (t) => {
  const { send } = await startApp(t);
  assert.equal((await send('POST', '/tasks', { title: 'x' })).status, 201);
  assert.equal((await send('POST', '/tasks', { title: 'x'.repeat(200) })).status, 201);
  assert.equal((await send('POST', '/tasks', { title: `  ${'x'.repeat(200)}  ` })).status, 201);
  assert.equal((await send('POST', '/tasks', { title: 'x'.repeat(201) })).status, 400);
  assert.equal((await send('POST', '/tasks', { title: '😀'.repeat(200) })).status, 201); // 200 characters, 400 code units
  assert.equal((await send('POST', '/tasks', { title: '😀'.repeat(201) })).status, 400);
});

test('bodies that are not a new task', async (t) => {
  const { send } = await startApp(t);
  const bad = [{}, { title: '' }, { title: '   ' }, { title: 5 }, { title: null }, { titel: 'typo' },
    { title: 'a', done: true }, { title: 'a', id: 9 }, [], ['title'], 'null', '"text"', '5'];
  for (const body of bad) {
    const res = await send('POST', '/tasks', body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.code, 'invalid_task', JSON.stringify(body));
    assert.equal(typeof res.body.error.message, 'string');
  }
  assert.deepEqual((await send('GET', '/tasks')).body, []);
});

test('bodies that are not a change', async (t) => {
  const { send } = await startApp(t);
  await send('POST', '/tasks', { title: 'a' });
  for (const body of [{}, { done: 'yes' }, { done: 1 }, { done: null }, { title: ' ' }, { title: 5 }, { title: 'x'.repeat(201) }, { id: 2 }, [], 'null']) {
    const res = await send('PATCH', '/tasks/1', body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.code, 'invalid_task');
  }
});

test('a wrong body for a missing task: the body is checked first', async (t) => {
  const { send } = await startApp(t);
  assert.equal((await send('PATCH', '/tasks/99', { done: 'yes' })).status, 400);
  assert.equal((await send('PATCH', '/tasks/99', { done: true })).status, 404);
});

test('a list is refused with a message that says why', async (t) => {
  const { send } = await startApp(t);
  assert.match((await send('POST', '/tasks', ['title'])).body.error.message, /must be a JSON object/);
});

test('ids that cannot exist: 404 for every method', async (t) => {
  const { send } = await startApp(t);
  await send('POST', '/tasks', { title: 'a' });
  for (const id of ['0', '-1', '01', '1.0', '1e0', '$ne', '99999999999999999999', '%7B%22$gt%22:0%7D']) {
    assert.equal((await send('GET', `/tasks/${id}`)).status, 404, id);
    assert.equal((await send('PATCH', `/tasks/${id}`, { done: true })).status, 404, id);
    assert.equal((await send('DELETE', `/tasks/${id}`)).status, 404, id);
  }
  assert.equal((await send('GET', '/tasks')).body[0].done, false);
});

test('half an emoji: the first answer and the stored task are the same', async (t) => {
  const { send } = await startApp(t);
  const created = await send('POST', '/tasks', '{"title":"\\ud83dx"}');
  assert.equal(created.body.title, '\ufffdx');
  assert.deepEqual((await send('GET', '/tasks/1')).body, created.body);
});
