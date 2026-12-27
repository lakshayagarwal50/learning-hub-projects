// Limits, headers, stolen passwords, and what the log says.
import { describe, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createStolenCheck } from '../src/accounts/stolen.ts';
import { ATTEMPTS } from '../src/limits.ts';
import { createLog } from '../src/log.ts';
import { ASHA, sender, serve, startAccounts } from './helpers.ts';

const from = (address: string) => ({ 'x-forwarded-for': address });
const email = 'x@example.com';
const codes = async (answers: Promise<{ status: number }>[]) => (await Promise.all(answers)).map(({ status }) => status);

describe('limits', () => {
  test('one visitor: all the addresses that cost us something count together', async (t) => {
    const { browser } = await startAccounts(t, { attempts: { perVisitor: 7, perAccount: 100, minutes: 1 }, google: { loginUrl: async () => 'https://google.example/', whoIs: async () => undefined } });
    const who = browser();
    const asks = [
      () => who.post('/signup', {}), () => who.post('/signup/finish', {}), () => who.post('/login', {}), () => who.post('/password-reset', {}),
      () => who.post('/password-reset/finish', {}), () => who.post('/me/password', {}), () => who.get('/login/google'), () => who.post('/login/google/connect', {}),
    ];
    const seen = [];
    for (const ask of asks) seen.push((await ask()).status);
    assert.deepEqual(seen, [400, 400, 400, 400, 400, 401, 303, 429]);
    for (const ask of asks) {
      const res = await ask();
      assert.deepEqual([res.status, res.body.error.code], [429, 'too_many_attempts']);
      assert.ok(Number(res.headers.get('retry-after')) > 0);
    }
    for (const path of ['/dishes', '/health', '/me']) assert.notEqual((await who.get(path)).status, 429); // everything else goes on
  });

  test('somebody who is out gets in again after a while', async (t) => {
    const { browser } = await startAccounts(t, { attempts: { perVisitor: 1, perAccount: 100, minutes: 1 / 120 } });
    const who = browser();
    assert.deepEqual([(await who.post('/login', {})).status, (await who.post('/login', {})).status], [400, 429]);
    await new Promise((done) => setTimeout(done, 600));
    assert.equal((await who.post('/login', {})).status, 400);
  });

  test('one account, tried from many computers', async (t) => {
    const { browser } = await startAccounts(t, { proxies: 1, attempts: { perVisitor: 100, perAccount: 3, minutes: 1 } });
    const attempt = (address: string, who: unknown = email) => browser().post('/login', { email: who, password: 'x' }, from(address));
    assert.deepEqual(await codes([attempt('203.0.113.1'), attempt('203.0.113.2', ' X@EXAMPLE.com'), attempt('203.0.113.3')]), [401, 401, 401]);
    const out = await attempt('203.0.113.4');
    assert.deepEqual([out.status, out.headers.get('retry-after')], [429, '60']);
    assert.equal((await attempt('203.0.113.4', 'zoya@example.com')).status, 401); // nobody else is affected
    assert.deepEqual(await codes([1, 2, 3, 4, 5].map(() => attempt('203.0.113.5', 7))), [400, 400, 400, 400, 400]); // no address: not a try for any account
  });

  test('nobody learns whether somebody else has just tried', async (t) => {
    const { browser } = await startAccounts(t, { attempts: { perVisitor: 77, perAccount: 88, minutes: 1 } });
    const { headers } = await browser().logIn('x@example.com', 'x');
    const told = [...headers].filter(([name]) => name.startsWith('ratelimit')).map(([, value]) => value).join();
    assert.match(told, /77/);
    assert.ok(!told.includes('88'));
  });

  test('a stolen session is no way around the limit for the password', async (t) => {
    const { browser, signUp } = await startAccounts(t, { proxies: 1, attempts: { perVisitor: 100, perAccount: 3, minutes: 1 } });
    await signUp();
    const thief = browser();
    await thief.logIn();
    const guess = (address: string) => thief.post('/me/password', { current: 'x', password: ASHA.password }, from(address));
    assert.deepEqual([(await guess('203.0.113.1')).status, (await guess('203.0.113.2')).status, (await guess('203.0.113.3')).status], [403, 403, 429]);
  });

  test('without a proxy, nobody can pretend to be somebody else. With one, its word counts', async (t) => {
    const attempts = { perVisitor: 1, perAccount: 100, minutes: 1 };
    const direct = await startAccounts(t, { attempts });
    assert.equal((await direct.browser().post('/login', {}, from('203.0.113.1'))).status, 400);
    assert.equal((await direct.browser().post('/login', {}, from('203.0.113.2'))).status, 429);
    const behind = await startAccounts(t, { attempts, proxies: 1 });
    const seen = [];
    // the last entry is from our proxy, and everything before could be a lie
    for (const address of ['203.0.113.1', '203.0.113.2', '198.51.100.9, 203.0.113.2', '2001:db8:1:1::1', '2001:db8:1:1::2']) seen.push((await behind.browser().post('/login', {}, from(address))).status);
    assert.deepEqual(seen, [400, 400, 429, 400, 429]); // one IPv6 network is one visitor
  });

  test('the real numbers', () => assert.deepEqual(ATTEMPTS, { perVisitor: 60, perAccount: 100, minutes: 15 }));
});

test('every answer tells the browser what it may do with it: nothing', async (t) => {
  const { browser } = await startAccounts(t);
  for (const path of ['/health', '/dishes', '/nothing', '/me']) {
    const { headers } = await browser().get(path);
    assert.equal(headers.get('content-security-policy'), "default-src 'none';frame-ancestors 'none'", path);
    assert.equal(headers.get('x-content-type-options'), 'nosniff', path);
    assert.match(headers.get('strict-transport-security')!, /^max-age=\d{8}/, path);
    assert.equal(headers.get('x-powered-by'), null, path);
  }
});

test('ready only with a database. Alive in any case', async (t) => {
  let there = true;
  const { send } = await serve(t, { isReady: async () => there });
  assert.deepEqual([(await send('/health/ready')).status, (await send('/health')).status], [200, 200]);
  there = false;
  const { status, body } = await send('/health/ready');
  assert.deepEqual([status, body.error.code, (await send('/health')).status], [503, 'database_unavailable', 200]);
});

describe('stolen passwords', () => {
  const hash = (password: string) => createHash('sha1').update(password).digest('hex').toUpperCase();
  async function list(t: TestContext, answer: (res: http.ServerResponse, path: string) => void) {
    const asked: { path: string; padding: unknown }[] = [];
    const server = http.createServer((req, res) => { asked.push({ path: req.url!, padding: req.headers['add-padding'] }); answer(res, req.url!); });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.close(); server.closeAllConnections(); });
    const errors: unknown[] = [];
    return { asked, errors, isStolen: createStolenCheck(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, (err) => errors.push(err)) };
  }

  test('only five characters of the hash leave the café', async (t) => {
    const [stolen, padded] = ['correct horse battery staple', 'only padding with a zero'];
    const { isStolen, asked, errors } = await list(t, (res) => res.end(`${'0'.repeat(35)}:5\r\n${hash(stolen).slice(5)}:42\r\n${hash(padded).slice(5)}:0`));
    assert.deepEqual([await isStolen(stolen), await isStolen('something else entirely'), await isStolen(padded)], [true, false, false]);
    assert.deepEqual(asked[0], { path: `/range/${hash(stolen).slice(0, 5)}`, padding: 'true' });
    assert.deepEqual(errors, []);
  });

  test('without the list, the café goes on, and the log knows', async (t) => {
    const password = 'correct horse battery staple';
    const broken = await list(t, (res) => { res.statusCode = 500; res.end(`${hash(password).slice(5)}:42`); });
    assert.equal(await broken.isStolen(password), false);
    assert.match(String(broken.errors[0]), /does not answer/);
    const silent = await list(t, () => {});
    const start = performance.now();
    assert.equal(await silent.isStolen(password), false);
    assert.ok(performance.now() - start < 4000);
    assert.equal(silent.errors.length, 1);
  });

  test('refused wherever a password is chosen, and the link goes on working', async (t) => {
    const bad = 'a stolen password, sadly';
    const asked: string[] = [];
    const { browser, mailed } = await startAccounts(t, { isStolen: async (password) => { asked.push(password); return password === bad; } });
    const refused = async (res: Promise<{ status: number; body: any }>) => {
      const { status, body } = await res;
      assert.equal(status, 400);
      assert.equal(body.error.code, 'invalid_input');
      assert.match(body.error.fields.password, /stolen/);
    };
    const asha = browser();
    await asha.post('/signup/finish', { token: 'x', name: 'Asha', password: bad });
    await asha.post('/password-reset/finish', { token: 'x', password: bad });
    assert.deepEqual(asked, []); // strangers can't make us ask
    await asha.post('/signup', { email: ASHA.email });
    const token = await mailed();
    await refused(asha.post('/signup/finish', { token, name: 'Asha', password: bad }));
    assert.equal((await asha.post('/signup/finish', { token, name: 'Asha', password: ASHA.password })).status, 201);
    await asha.logIn();
    await refused(asha.post('/me/password', { current: ASHA.password, password: bad }));
    await asha.post('/password-reset', { email: ASHA.email });
    const reset = await mailed();
    await refused(asha.post('/password-reset/finish', { token: reset, password: bad }));
    assert.equal((await asha.post('/password-reset/finish', { token: reset, password: ASHA.password })).status, 204);
  });
});

describe('the log', () => {
  function logbook(level = 'info') {
    const lines: any[] = [];
    return { lines, log: createLog(level, { write: (text: string) => { lines.push(JSON.parse(text)); } }) };
  }
  const settled = async (lines: unknown[], count: number) => { while (lines.length < count) await new Promise((done) => setTimeout(done, 5)); };

  test('one line for each request, without anything private', async (t) => {
    const { lines, log } = logbook();
    const { browser } = await startAccounts(t, { log });
    const res = await browser().get('/dishes/5f?code=s3cret', { 'x-request-id': 'mine', cookie: 'session=s3cret' });
    await browser().get('/nothing?x=s3cret');
    await browser().post('/login', { email: 'asha@example.com', password: 's3cret' });
    await settled(lines, 3);
    const { time, requestId, ms, ...line } = lines[0];
    assert.deepEqual(line, { level: 'info', method: 'GET', route: '/dishes/:id', status: 404, msg: 'request' });
    assert.match(time, /^\d{4}-\d\d-\d\dT.*Z$/);
    assert.ok(Number.isInteger(ms));
    assert.match(requestId, /^[0-9a-f-]{36}$/);
    assert.equal(res.headers.get('x-request-id'), requestId);
    assert.deepEqual([lines[1].route, lines[2].route, lines[2].status], ['none', '/login', 401]);
    assert.equal(new Set(lines.map((one) => one.requestId)).size, 3);
    assert.ok(!/s3cret|asha|mine/.test(JSON.stringify(lines)));
  });

  test('whatever happens during a request has its number, also when two overlap', async (t) => {
    const { lines, log } = logbook();
      const { port } = await serve(t, { log, isReady: async () => { log.info({ only: 'here' }, 'before'); await new Promise((done) => setTimeout(done, 20)); log.info('after'); return false; } });
    const send = sender(port);
    const ids = (await Promise.all([send('/health/ready'), send('/health/ready')])).map(({ headers }) => headers.get('x-request-id'));
    await settled(lines, 6);
    for (const id of ids) assert.deepEqual(lines.filter((line) => line.requestId === id).map(({ msg, level }) => [msg, level]), [['before', 'info'], ['after', 'info'], ['request', 'error']]);
    // what one line says doesn't stick to the ones after it
    assert.deepEqual(lines.filter((line) => 'only' in line).map(({ msg }) => msg), ['before', 'before']);
  });

  test('an error brings its story along, but no data', () => {
    const { lines, log } = logbook('warn');
    log.info('quiet');
    log.error({ err: Object.assign(new TypeError('outside', { cause: new Error('inside') }), { document: { email: 'asha@example.com' } }) });
    log.error({ err: 'only text' });
    assert.equal(lines.length, 2);
    const { type, message, stack, cause, ...rest } = lines[0].err;
    assert.deepEqual([type, message, cause.message, rest], ['TypeError', 'outside', 'inside', {}]);
    assert.match(stack, /security\.test/);
    assert.deepEqual(lines[1].err, { message: 'only text' });
  });
});
