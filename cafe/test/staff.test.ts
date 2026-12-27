// Who works here, and what a role allows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { ROLES, may } from '../src/accounts/roles.ts';
import { ASHA, MANAGER, brokenStaff, serve, slowSender, startAccounts } from './helpers.ts';

const code = (res: { status: number; body: any }) => [res.status, res.body?.error?.code];
const notAllowed = [403, 'not_allowed'];
const loggedOut = [401, 'not_logged_in'];
const nobody = '0'.repeat(24);

test('the table of roles', () => {
  const allowed = (what: Parameters<typeof may>[1]) => ROLES.filter((role) => may(role, what));
  assert.deepEqual(allowed('mark sold out'), ['staff', 'manager']);
  assert.deepEqual(allowed('change the menu'), ['manager']);
  assert.deepEqual(allowed('manage staff'), ['manager']);
});

test('everybody starts as a customer, and cannot choose anything else', async (t) => {
  const { browser, signUp, mailed, User } = await startAccounts(t);
  const { id, role } = await signUp();
  assert.equal(role, 'customer');
  const asha = browser();
  assert.equal((await asha.logIn()).body.role, 'customer');
  await asha.post('/signup', { email: 'zoya@example.com' });
  const token = await mailed();
  assert.deepEqual(code(await asha.post('/signup/finish', { token, name: 'Zoya', password: ASHA.password, role: 'manager' })), [400, 'invalid_input']);
  await User.collection.updateOne({}, { $unset: { role: 1 } }); // an account from café 3
  assert.deepEqual((await asha.get('/me')).body, { id, name: 'Asha', email: ASHA.email, role: 'customer' });
  assert.deepEqual(code(await asha.get('/staff')), notAllowed);
});

test('from customer to cook, to manager, and back', async (t) => {
  const { browser, signUp, hire, mails, finished, User, changes, connection } = await startAccounts(t);
  const { id } = await signUp('ravi@example.com', ASHA.password, 'Ravi');
  await User.collection.updateOne({ name: 'Ravi' }, { $unset: { role: 1 } }); // from café 3
  const meera = await hire('manager', 'meera');
  const ravi = browser();
  const logIn = () => ravi.logIn('ravi@example.com');
  await logIn();

  const added = await meera.post('/staff', { email: ' Ravi@Example.com ', role: 'staff' });
  const colleague = { id, name: 'Ravi', email: 'ravi@example.com', role: 'staff' };
  assert.deepEqual([added.status, added.headers.get('location'), added.body], [201, `/staff/${id}`, colleague]);
  await finished();
  assert.equal(mails.at(-1)!.to, 'ravi@example.com');
  assert.match(mails.at(-1)!.text, /is now: staff\.[^]*http:\/\/localhost:3000\/login/);
  assert.deepEqual(code(await ravi.get('/me')), loggedOut); // a stolen cookie doesn't become a cook's cookie
  assert.equal((await logIn()).body.role, 'staff');
  assert.deepEqual(code(await ravi.get('/staff')), notAllowed);

  const count = mails.length;
  assert.deepEqual((await meera.patch(`/staff/${id}`, { role: 'staff' })).body, colleague); // nothing new
  await finished();
  assert.equal(mails.length, count);
  assert.equal((await ravi.get('/me')).status, 200);

  assert.equal((await meera.patch(`/staff/${id}`, { role: 'manager' })).body.role, 'manager');
  await finished();
  assert.deepEqual(mails.slice(count).map(({ to }) => to).sort(), ['meera@cafe.example', 'ravi@example.com']); // the managers hear of it, too
  assert.match(mails.slice(count).find(({ to }) => to.startsWith('ravi'))!.text, /is now: manager\./);
  assert.match(mails.slice(count).find(({ to }) => to.startsWith('meera'))!.text, /^ravi@example\.com is a manager now[^]*http:\/\/localhost:3000\/forgotten-password/);
  assert.deepEqual(code(await ravi.get('/me')), loggedOut);
  await logIn();
  await hire('staff', 'anil');
  await hire('customer', 'zoya');
  await hire('manager', 'Lata');
  assert.deepEqual((await ravi.get('/staff')).body.map((person: any) => `${person.role} ${person.name}`), ['manager Lata', 'manager meera', 'manager Ravi', 'staff anil']);

  assert.equal((await meera.delete(`/staff/${id.toUpperCase()}`)).status, 204); // the log has it in small letters all the same
  assert.deepEqual(code(await ravi.get('/staff')), loggedOut);
  assert.equal((await logIn()).body.role, 'customer');
  assert.deepEqual(code(await ravi.get('/staff')), notAllowed);
  await finished();
  assert.match(mails.at(-1)!.text, /don't work at/);
  assert.deepEqual(changes, [`POST /staff/${id} as staff`, `PATCH /staff/${id} as manager`, `DELETE /staff/${id}`].map((what) => `manager ${meera.id}: ${what}`));
  assert.equal((await connection.collection('users').findOne({ name: 'Ravi' }))!.version, 3);
});

test('who cannot be added, changed or removed', async (t) => {
  const { hire } = await startAccounts(t);
  const meera = await hire('manager', 'meera');
  const ravi = await hire('staff', 'ravi');
  const zoya = await hire('customer', 'zoya');
  assert.deepEqual(code(await meera.post('/staff', { email: 'nobody@example.com', role: 'staff' })), [404, 'no_account']);
  for (const { email } of [ravi, meera]) assert.deepEqual(code(await meera.post('/staff', { email, role: 'manager' })), [409, 'works_here']);
  for (const id of [zoya.id, nobody, 'x']) { // customers aren't staff, even if there's an account
    assert.deepEqual(code(await meera.patch(`/staff/${id}`, { role: 'staff' })), [404, 'not_found'], id);
    assert.deepEqual(code(await meera.delete(`/staff/${id}`)), [404, 'not_found'], id);
  }
  for (const own of [meera.id, meera.id.toUpperCase(), `%${meera.id.charCodeAt(0).toString(16)}${meera.id.slice(1)}`]) { // however it's written
    assert.deepEqual(code(await meera.patch(`/staff/${own}`, { role: 'staff' })), [403, 'own_role'], own);
    assert.deepEqual(code(await meera.delete(`/staff/${own}`)), [403, 'own_role'], own);
  }
  assert.equal((await meera.get('/me')).body.role, 'manager');
  assert.equal((await ravi.get('/me')).body.role, 'staff');

  const only = 'must be "staff" or "manager"';
  for (const [body, fields] of [[{}, { email: 'is missing', role: 'is missing' }], [{ email: 'x', role: 'customer' }, { email: 'must be an email address', role: only }], [{ email: 'x@y.zz', role: 'staff', name: 'x' }, { name: 'is not a field that can be sent' }]] as const) {
    assert.deepEqual((await meera.post('/staff', body)).body.error.fields, fields);
  }
  for (const [role, message] of [[undefined, 'is missing'], ['customer', only], [1, only]]) assert.deepEqual((await meera.patch(`/staff/${ravi.id}`, { role })).body.error.fields, { role: message });
  assert.equal((await meera.patch(`/staff/${ravi.id}`, { role: 'manager', name: 'x' })).status, 400);
});

test('only managers get in, and the others learn nothing', async (t) => {
  const { hire, browser } = await startAccounts(t);
  const ravi = await hire('staff', 'ravi');
  const zoya = await hire('customer', 'zoya');
  for (const [person, answer] of [[browser(), loggedOut], [zoya, notAllowed], [ravi, notAllowed]] as const) {
    for (const res of [await person.get('/staff'), await person.post('/staff', { email: zoya.email, role: 'staff' }), await person.post('/staff', {}), await person.patch(`/staff/${zoya.id}`, { role: 'staff' }), await person.delete(`/staff/${ravi.id}`)]) {
      assert.deepEqual(code(res), answer);
      assert.equal(res.headers.get('cache-control'), 'no-store');
    }
  }
  for (const path of ['/Staff', '/staff/', `/staff/${ravi.id}/`]) assert.equal((await ravi.get(path)).status, 404, path);
});

test('two managers throw each other out at the same moment: one stays', async (t) => {
  const { hire, staff, User } = await startAccounts(t);
  for (let round = 0; round < 5; round++) {
    const [meera, lata] = [await hire('manager', `meera${round}`), await hire('manager', `lata${round}`)];
    // both have passed the guard already
    const results = await Promise.all([staff.remove(meera.id, lata.id), staff.change(lata.id, meera.id, 'staff')]);
    assert.deepEqual(results, [{ removed: lata.id }, { problem: 'not_allowed' }]);
    assert.equal(await User.countDocuments({ role: 'manager' }), 1);
    const priya = await hire('manager', `priya${round}`); // and if the slower one is only made a cook
    const [first, second] = await Promise.all([staff.change(meera.id, priya.id, 'staff'), staff.remove(priya.id, meera.id)]);
    assert.deepEqual(['colleague' in first && first.colleague.role, second], ['staff', { problem: 'not_allowed' }]);
    await User.deleteMany();
  }
  assert.deepEqual(await staff.add(nobody, { email: ASHA.email, role: 'manager' }), { problem: 'not_allowed' });
});

test('logged out while the body is still on its way: too late', async (t) => {
  const { hire, port, User, dishes } = await startAccounts(t, { withMenu: true });
  const meera = await hire('manager', 'meera');
  const lata = await hire('manager', 'lata');
  const ravi = await hire('staff', 'ravi');
  const zoya = await hire('customer', 'zoya');
  const dish = `/dishes/${dishes[1]!._id}`;
  const before = (await meera.get('/dishes')).body;
  const start = (path: string, method: string, body: unknown, session: string) => slowSender(port, path, method, body, session);
  const held = await Promise.all([
    start('/staff', 'POST', { email: zoya.email, role: 'manager' }, 'lata-token'),
    start(`/staff/${ravi.id}`, 'PATCH', { role: 'manager' }, 'lata-token'),
    start(dish, 'PATCH', { priceInPaise: 1 }, 'lata-token'),
    start('/dishes', 'POST', { name: 'Idli', priceInPaise: 1, vegetarian: true, category: 'snacks' }, 'lata-token'),
    start(dish, 'PATCH', { soldOut: true }, 'ravi-token'),
  ]);
  await wait(100); // the guard has let them in
  assert.equal((await lata.delete('/me/sessions')).status, 204);
  assert.equal((await meera.delete(`/staff/${ravi.id}`)).status, 204);
  assert.deepEqual(await Promise.all(held.map((request) => request.finish())), [401, 401, 401, 401, 401]);
  assert.deepEqual((await User.find({ role: 'manager' }).sort({ name: 1 }).lean()).map(({ name }) => name), ['lata', 'meera']);
  assert.deepEqual((await meera.get('/dishes')).body, before);
});

test('not a manager any more when it is their turn: 403', async (t) => {
  const refused = async () => ({ problem: 'not_allowed' as const });
  const { send, errors } = await serve(t, { staff: { ...brokenStaff(new Error('x')), add: refused, change: refused, remove: refused } });
  for (const [path, method, body] of [['/staff', 'POST', { email: ASHA.email, role: 'staff' }], ['/staff/x', 'PATCH', { role: 'staff' }], ['/staff/x', 'DELETE']] as const) {
    assert.deepEqual(code(await send(path, method, body, MANAGER)), notAllowed);
  }
  for (const [path, allowed] of [['/staff', 'GET, HEAD, POST'], ['/staff/x', 'PATCH, DELETE']]) {
    const res = await send(path!, 'PUT');
    assert.deepEqual([res.status, res.headers.get('allow')], [405, allowed]);
  }
  assert.deepEqual(errors, []);
});

test('the database itself knows only three roles', async (t) => {
  const { User } = await startAccounts(t);
  const asha = { name: 'Asha', email: ASHA.email, passwordHash: 'x' };
  for (const role of ['boss', '', null]) await assert.rejects(User.create({ ...asha, role } as any), /role/);
  assert.equal((await User.create(asha)).role, 'customer');
});

test('a new role also makes an open link for a new password worthless', async (t) => {
  const { hire, signUp, browser, mailed } = await startAccounts(t);
  const { id } = await signUp();
  const meera = await hire('manager', 'meera');
  await browser().post('/password-reset', { email: ASHA.email });
  const token = await mailed();
  assert.equal((await meera.post('/staff', { email: ASHA.email, role: 'staff' })).body.id, id);
  assert.deepEqual(code(await browser().post('/password-reset/finish', { token, password: 'samosa on a rainy day' })), [400, 'invalid_link']);
});
