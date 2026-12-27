// Signing up, logging in and out, new passwords.
import { argon2Sync } from 'node:crypto';
import { test } from 'node:test';
import { hashToken } from '../src/accounts/token.ts';
import assert from 'node:assert/strict';
import { hashPassword, isPassword } from '../src/accounts/password.ts';
import { ASHA, startAccounts } from './helpers.ts';

const NEW = 'samosa on a rainy day';
const code = (res: { status: number; body: any }) => [res.status, res.body?.error?.code];
const invalid = [400, 'invalid_input'];
const badLink = [400, 'invalid_link'];
const loggedOut = [401, 'not_logged_in'];

test('from signing up to logging out', async (t) => {
  const { browser, mails, mailed, User, errors } = await startAccounts(t);
  const asha = browser();
  const asked = await asha.post('/signup', { email: ' Asha@Example.COM ' });
  assert.deepEqual([asked.status, asked.text, asked.set], [202, '', undefined]);
  const token = await mailed();
  assert.equal(mails.length, 1);
  assert.equal(mails[0]!.to, ASHA.email);
  assert.match(mails[0]!.text, /^http:\/\/localhost:3000\/finish-signup#token=[\w-]{43}$/m);
  assert.equal(await User.countDocuments(), 0); // no password, no account
  assert.deepEqual(code(await asha.logIn()), [401, 'wrong_login']);

  const made = await asha.post('/signup/finish', { token, name: ' Asha ', password: ASHA.password });
  assert.deepEqual([made.status, made.body, made.set], [201, { id: made.body.id, name: 'Asha', email: ASHA.email, role: 'customer' }, undefined]);
  assert.deepEqual(code(await asha.get('/me')), loggedOut);

  const entered = await asha.logIn('ASHA@example.com');
  assert.deepEqual([entered.status, entered.body], [200, made.body]);
  assert.match(entered.set!, /^session=[\w-]{43}; Max-Age=2592000; Path=\/; Expires=[^;]+; HttpOnly; SameSite=Lax$/);
  const me = await asha.get('/me');
  assert.deepEqual([me.status, me.body], [200, made.body]);

  const { cookie } = asha.jar;
  const out = await asha.post('/logout');
  assert.deepEqual([out.status, out.text, asha.jar.cookie], [204, '', '']);
  asha.jar.cookie = cookie; // somebody has kept it
  assert.deepEqual(code(await asha.get('/me')), loggedOut);
  assert.equal((await browser().post('/logout')).status, 204); // never was logged in
  assert.deepEqual(errors, []);
});

test('nothing that opens a door is in the database', async (t) => {
  const { browser, signUp, connection, mailed } = await startAccounts(t);
  await signUp();
  const asha = browser();
  await asha.logIn();
  await asha.post('/password-reset', { email: ASHA.email });
  const secrets = [ASHA.password, asha.jar.cookie.split('=')[1]!, await mailed()];
  let everything = '';
  for (const { name } of await connection.listCollections()) everything += JSON.stringify(await connection.collection(name).find().toArray());
  assert.match(everything, /\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  for (const secret of secrets) assert.ok(!everything.includes(secret));
});

test('nobody can find out who has an account', async (t) => {
  const { browser, signUp, mails, finished, connection } = await startAccounts(t);
  await signUp();
  const stranger = browser();
  const same = async (path: string, bodies: [object, object]) => {
    const [known, unknown] = [await stranger.post(path, bodies[0]), await stranger.post(path, bodies[1])];
    assert.deepEqual([known.status, known.text, [...known.headers.keys()]], [unknown.status, unknown.text, [...unknown.headers.keys()]], path);
    return known;
  };
  const other = 'nobody@example.com';
  assert.equal((await same('/signup', [{ email: ASHA.email }, { email: other }])).status, 202);
  assert.equal((await same('/password-reset', [{ email: ASHA.email }, { email: other }])).status, 202);
  assert.equal((await same('/login', [{ email: ASHA.email, password: 'wrong' }, { email: other, password: 'wrong' }])).status, 401);
  await finished();
  assert.deepEqual(mails.slice(1).map(({ to, subject }) => `${to}: ${subject}`).sort(), [
    "asha@example.com: A new password for Meera's café",
    "asha@example.com: You already have an account at Meera's café",
    "nobody@example.com: Your account at Meera's café",
  ]);

  // Without an account, the slow hash is calculated as well. The database is quick here, so the hash is nearly all of the time.
  const times = async (email: string) => {
    const all = [];
    for (let i = 0; i < 9; i++) {
      const start = performance.now();
      await stranger.logIn(email, 'wrong');
      all.push(performance.now() - start);
    }
    return all.sort((a, b) => a - b)[4]!; // the one in the middle
  };
  const [known, unknown] = [await times(ASHA.email), await times(other)];
  assert.ok(unknown > known / 3, `${known} ms and ${unknown} ms`);
  assert.ok(connection);
});

test('the answer does not wait for the mail, and a mail that fails is only our problem', async (t) => {
  let fail = () => {};
  const { browser, signUp, mailErrors, finished } = await startAccounts(t, { sendMail: async ({ to }) => { if (to !== ASHA.email) await new Promise<void>((_, no) => { fail = () => no(new Error('no mail today')); }); } });
  await signUp();
  assert.equal((await browser().post('/signup', { email: 'zoya@example.com' })).status, 202); // and the mail hasn't even left
  while (mailErrors.length === 0) { fail(); await new Promise((done) => setTimeout(done, 10)); }
  await finished();
  assert.equal(String(mailErrors), 'Error: no mail today');
});

test('signing up with somebody else’s address gets you nothing', async (t) => {
  const { browser, mails, mailed, signUp, User } = await startAccounts(t);
  await browser().post('/signup', { email: 'zoya@example.com' });
  const first = await mailed();
  assert.deepEqual(code(await browser().post('/signup', { email: 'zoya@example.com', name: 'WIN A PRIZE' })), invalid); // no words of a stranger
  await signUp('zoya@example.com', NEW, 'Zoya'); // the real one isn't held up by that
  assert.deepEqual(code(await browser().post('/signup/finish', { token: first, name: 'Asha', password: ASHA.password })), badLink);
  assert.equal((await browser().logIn('zoya@example.com', NEW)).body.name, 'Zoya');
  assert.equal(await User.countDocuments(), 1);
});

test('signing up again with an account: the mail offers a new password instead', async (t) => {
  const { browser, signUp, mails, mailed } = await startAccounts(t);
  await signUp();
  await browser().post('/signup', { email: ASHA.email });
  const token = await mailed();
  assert.match(mails.at(-1)!.text, /\/new-password#token=/);
  assert.deepEqual(code(await browser().post('/signup/finish', { token, name: 'Asha', password: NEW })), badLink); // the wrong kind of link
  assert.equal((await browser().post('/password-reset/finish', { token, password: NEW })).status, 204);
  assert.equal((await browser().logIn(ASHA.email, NEW)).status, 200);
});

test('a link works once, for one hour, and survives a password that is too short', async (t) => {
  const { browser, mailed, signUp, Link } = await startAccounts(t);
  const visitor = browser();
  const signup = async () => { await visitor.post('/signup', { email: 'zoya@example.com' }); return mailed(); };
  const finish = (token: string, password = ASHA.password, path = '/signup/finish') => visitor.post(path, { token, password, ...(path === '/signup/finish' && { name: 'Zoya' }) });

  const token = await signup();
  const { expiresAt } = (await Link.findOne().lean())!;
  assert.ok(Math.abs(expiresAt.getTime() - Date.now() - 3_600_000) < 5000);
  assert.deepEqual(code(await finish(token, 'too short')), invalid);
  assert.deepEqual(code(await finish(token, ASHA.password, '/password-reset/finish')), badLink); // the wrong kind
  const both = await Promise.all([finish(token), finish(token, NEW)]);
  assert.deepEqual(both.map((res) => res.status).sort(), [201, 400]);
  assert.deepEqual(code(await finish(token)), badLink);
  for (const madeUp of ['', 'x', 'é😀', 'x'.repeat(5000)]) assert.deepEqual(code(await finish(madeUp)), badLink);

  await signUp();
  for (const [path, ask] of [['/signup/finish', () => visitor.post('/signup', { email: 'new@example.com' })], ['/password-reset/finish', () => visitor.post('/password-reset', { email: ASHA.email })]] as const) {
    await ask();
    const late = await mailed();
    await Link.updateMany({}, { expiresAt: new Date(Date.now() - 1) });
    assert.deepEqual(code(await finish(late, NEW, path)), badLink, path);
  }
});

test('forgotten password: new one, once, logged out everywhere, and the owner is told', async (t) => {
  const { browser, signUp, mails, mailed, finished } = await startAccounts(t);
  await signUp();
  const [phone, laptop] = [browser(), browser()];
  await phone.logIn();
  await phone.post('/password-reset', { email: 'ASHA@example.com' });
  const older = await mailed();
  assert.match(mails.at(-1)!.text, /^http:\/\/localhost:3000\/new-password#token=/m);
  await phone.post('/password-reset', { email: ASHA.email });
  const token = await mailed();
  assert.equal((await phone.get('/me')).status, 200); // asking alone changes nothing
  assert.deepEqual(code(await laptop.post('/password-reset/finish', { token, password: 'short' })), invalid);

  const done = await laptop.post('/password-reset/finish', { token, password: NEW });
  assert.deepEqual([done.status, done.text, done.set], [204, '', undefined]);
  assert.deepEqual(code(await phone.get('/me')), loggedOut);
  assert.deepEqual(code(await laptop.logIn()), [401, 'wrong_login']);
  assert.equal((await laptop.logIn(ASHA.email, NEW)).status, 200);
  for (const used of [token, older]) assert.deepEqual(code(await laptop.post('/password-reset/finish', { token: used, password: ASHA.password })), badLink);
  await finished();
  assert.deepEqual([mails.at(-1)!.to, mails.at(-1)!.subject], [ASHA.email, 'Your password has been changed']);
  assert.doesNotMatch(mails.map((mail) => mail.text).join(), /samosa on|chai with/);
});

test('two links for a new password at the same moment: only one counts', async (t) => {
  const { browser, signUp, mailed, User } = await startAccounts(t);
  await signUp();
  const tokens: string[] = [];
  for (let i = 0; i < 2; i++) { await browser().post('/password-reset', { email: ASHA.email }); tokens.push(await mailed()); }
  const all = await Promise.all(tokens.map((token, i) => browser().post('/password-reset/finish', { token, password: `${NEW} ${i}` })));
  assert.deepEqual(all.map((res) => res.status).sort(), [204, 400]);
  assert.equal((await User.findOne().lean())!.version, 1);
  const winner = all.findIndex((res) => res.status === 204);
  assert.equal((await browser().logIn(ASHA.email, `${NEW} ${winner}`)).status, 200);
});

test('a login that began with the old password is worthless after the new one', async (t) => {
  const { browser, signUp, mailed, Session, User } = await startAccounts(t);
  const { id } = await signUp();
  await browser().post('/password-reset', { email: ASHA.email });
  const token = await mailed();
  // A hash that takes very long to check, so that the owner is certainly faster than the thief
  const salt = Buffer.from('sixteen bytes ok');
  const slow = { memory: 19456, passes: 100, parallelism: 1 };
  const hash = argon2Sync('argon2id', { ...slow, message: ASHA.password, nonce: salt, tagLength: 32 });
  await User.updateOne({ _id: id }, { passwordHash: `$argon2id$v=19$m=19456,t=100,p=1$${salt.toString('base64').replace(/=+$/, '')}$${hash.toString('base64').replace(/=+$/, '')}` });
  const thief = browser();
  const login = thief.logIn();
  await new Promise((done) => setTimeout(done, 200)); // now it's calculating
  assert.equal((await browser().post('/password-reset/finish', { token, password: NEW })).status, 204);
  assert.equal(await Session.countDocuments(), 0, 'the login must still be running, or else this test shows nothing');
  assert.equal((await login).status, 200); // the old password was right when it was read
  assert.deepEqual(code(await thief.get('/me')), loggedOut);
});

test('changing the password: needs the current one, logs out the others, keeps this device', async (t) => {
  const { browser, signUp, mails, finished, mailed } = await startAccounts(t);
  await signUp();
  const [phone, laptop] = [browser(), browser()];
  await phone.logIn();
  await laptop.logIn();
  assert.equal((await phone.get('/me')).status, 200); // the laptop hasn't logged out the phone
  await laptop.post('/password-reset', { email: ASHA.email });
  const link = await mailed();

  const before = laptop.jar.cookie;
  assert.deepEqual(code(await laptop.post('/me/password', { current: 'wrong', password: NEW })), [403, 'wrong_password']);
  assert.deepEqual(code(await browser().post('/me/password', { current: ASHA.password, password: NEW })), loggedOut);
  assert.equal((await phone.get('/me')).status, 200);
  const done = await laptop.post('/me/password', { current: ASHA.password, password: NEW });
  assert.deepEqual([done.status, done.text], [204, '']);
  assert.notEqual(laptop.jar.cookie, before);
  assert.equal((await laptop.get('/me')).status, 200);
  assert.deepEqual(code(await phone.get('/me')), loggedOut);
  assert.deepEqual(code(await phone.post('/password-reset/finish', { token: link, password: ASHA.password })), badLink);
  assert.equal((await phone.logIn(ASHA.email, NEW)).status, 200);
  await finished();
  assert.equal(mails.at(-1)!.subject, 'Your password has been changed');
});

test('logging out: only here, or everywhere', async (t) => {
  const { browser, signUp, Session } = await startAccounts(t);
  await signUp();
  const [phone, laptop, tablet] = [browser(), browser(), browser()];
  for (const device of [phone, laptop, tablet]) await device.logIn();
  await signUp('zoya@example.com', NEW, 'Zoya');
  const zoya = browser();
  await zoya.logIn('zoya@example.com', NEW);
  await phone.post('/logout');
  assert.equal((await laptop.get('/me')).status, 200);
  const everywhere = await laptop.delete('/me/sessions');
  assert.deepEqual([everywhere.status, laptop.jar.cookie], [204, '']);
  assert.deepEqual(code(await tablet.get('/me')), loggedOut);
  assert.deepEqual(code(await tablet.delete('/me/sessions')), loggedOut);
  assert.equal((await tablet.logIn()).status, 200);
  const count = await Session.countDocuments();
  const old = tablet.jar.cookie;
  await tablet.logIn(); // again, in the same browser: the old session ends
  assert.equal(await Session.countDocuments(), count);
  assert.notEqual(tablet.jar.cookie, old);
  assert.equal((await zoya.get('/me')).status, 200); // "everywhere" isn't "everybody"
  await tablet.logIn('zoya@example.com', NEW); // even if somebody else logs in there
  assert.equal(await Session.countDocuments(), count);
});

test('sessions: 30 days, only ours, and none without a user', async (t) => {
  const { browser, signUp, Session, User, errors } = await startAccounts(t);
  await signUp();
  const asha = browser();
  for (const cookie of ['session=made-up', 'session=', 'session', '=;;=', 'other=1; session=%E0%A4%A', 'xsession=1']) {
    asha.jar.cookie = cookie;
    assert.deepEqual(code(await asha.get('/me')), loggedOut, cookie);
  }
  asha.jar.cookie = 'session=chosen-by-a-stranger'; // logging in doesn't make it valid
  await asha.logIn();
  assert.doesNotMatch(asha.jar.cookie, /stranger/);

  const good = asha.jar.cookie;
  asha.jar.cookie = `xsession=1; ${good}; other=2`; // among others
  assert.equal((await asha.get('/me')).status, 200);
  asha.jar.cookie = good;
  asha.jar.cookie = `theme=dark; ${good}; lang=hi`;
  assert.equal((await asha.get('/me')).status, 200);
  const { expiresAt } = (await Session.findOne().lean())!;
  assert.ok(Math.abs(expiresAt.getTime() - Date.now() - 30 * 86_400_000) < 5000);
  await Session.updateMany({}, { expiresAt: new Date(Date.now() - 1) });
  assert.deepEqual(code(await asha.get('/me')), loggedOut);
  await Session.updateMany({}, { expiresAt });
  assert.equal((await asha.get('/me')).status, 200);
  await User.deleteMany();
  assert.deepEqual(code(await asha.get('/me')), loggedOut);
  assert.deepEqual(errors, []);
});

test('MongoDB clears away old sessions and links by itself', async (t) => {
  const { Session, Link } = await startAccounts(t);
  for (const model of [Session, Link]) {
    const indexes = await model.collection.indexes();
    assert.equal(indexes.find((index) => index.key.expiresAt)?.expireAfterSeconds, 0);
  }
});

test('over https, the cookie is stricter', async (t) => {
  const { browser, signUp } = await startAccounts(t, { appUrl: 'https://cafe.example' });
  await signUp();
  const asha = browser();
  assert.match((await asha.logIn()).set!, /^__Host-session=[\w-]{43}; Max-Age=2592000; Path=\/; Expires=[^;]+; HttpOnly; Secure; SameSite=Lax$/);
  assert.equal((await asha.get('/me')).status, 200);
  assert.match((await asha.post('/logout')).set!, /^__Host-session=; Path=\/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax$/);
  asha.jar.cookie = 'session=x';
  assert.deepEqual(code(await asha.get('/me')), loggedOut);
});

test('at most three open links for one address and one purpose', async (t) => {
  const { browser, signUp, mails, finished, Link } = await startAccounts(t);
  await signUp();
  mails.length = 0;
  const ask = async (path: string, body: object) => { assert.equal((await browser().post(path, body)).status, 202); await finished(); };
  for (let i = 0; i < 5; i++) await ask('/password-reset', { email: ASHA.email });
  await ask('/signup', { email: ASHA.email }); // the same kind of link
  assert.equal(mails.length, 3);
  for (let i = 0; i < 5; i++) await ask('/signup', { email: 'zoya@example.com' });
  assert.equal(mails.length, 6);
  await ask('/signup', { email: 'third@example.com' });
  await Link.updateMany({ purpose: 'signup' }, { email: ASHA.email }); // another purpose doesn't count
  mails.pop();
  await Link.updateOne({ purpose: 'reset' }, { expiresAt: new Date(Date.now() - 1) });
  await ask('/password-reset', { email: ASHA.email });
  assert.equal(mails.length, 7);
});

test('a hundred requests at once: still only three mails', async (t) => {
  const { accounts, browser, mails, finished } = await startAccounts(t);
  await Promise.all(Array.from({ length: 30 }, () => accounts.requestSignup(ASHA.email))); // really at once, without HTTP in between
  await finished();
  assert.equal(mails.splice(0).length, 3);
  await Promise.all(Array.from({ length: 100 }, () => browser().post('/signup', { email: 'zoya@example.com' })));
  await finished();
  assert.equal(mails.length, 3);
});

test('dead links neither count nor do any harm', async (t) => {
  const { browser, signUp, mails, mailed, finished } = await startAccounts(t);
  const early = async (path: string) => { for (let i = 0; i < 3; i++) await browser().post(path, { email: ASHA.email }); await finished(); };
  await early('/password-reset'); // before there's an account: no mail, and no harm later
  assert.equal(mails.length, 0);
  await signUp();
  await early('/password-reset');
  assert.equal(mails.length, 4);
  const old = await mailed();
  const asha = browser();
  await asha.logIn();
  await asha.delete('/me/sessions'); // the three links are dead now
  await asha.post('/password-reset', { email: ASHA.email });
  const fresh = await mailed();
  assert.notEqual(fresh, old);
  assert.deepEqual(code(await asha.post('/password-reset/finish', { token: old, password: NEW })), badLink);
  assert.equal((await asha.post('/password-reset/finish', { token: fresh, password: NEW })).status, 204);
});

test('links: only for their own purpose, tidied up after use, and a newer one stays', async (t) => {
  const { browser, signUp, mailed, User, Link } = await startAccounts(t);
  const visitor = browser();
  const { id } = await signUp();
  assert.equal((await User.findOne())!.passwordHash, undefined); // only for those who ask for it by name
  assert.equal(await Link.countDocuments(), 0); // the one for signing up is gone
  const link = (token: string, more: object) => Link.create({ tokenHash: hashToken(token), email: ASHA.email, user: id, version: 0, expiresAt: new Date(Date.now() + 60_000), ...more });
  const reset = (token: string) => visitor.post('/password-reset/finish', { token, password: NEW });

  await link('signup', { purpose: 'signup' });
  assert.deepEqual(code(await reset('signup')), badLink);

  await link('newer', { purpose: 'reset', version: 1 }); // as if she'd asked for it right after the new password
  await visitor.post('/password-reset', { email: ASHA.email });
  assert.equal((await reset(await mailed())).status, 204);
  assert.equal((await reset('newer')).status, 204);

  await link('reset', { purpose: 'reset', version: 2 });
  await User.deleteMany();
  assert.deepEqual(code(await visitor.post('/signup/finish', { token: 'reset', name: 'Asha', password: NEW })), badLink);
});

test('one link that cannot be saved does not stop the next ones', async (t) => {
  const { browser, mails, finished, Link } = await startAccounts(t);
  const broken = t.mock.method(Link, 'create', async () => { throw new Error('disk full'); });
  await browser().post('/signup', { email: 'zoya@example.com' });
  await finished();
  broken.mock.restore();
  await browser().post('/signup', { email: 'zoya@example.com' });
  await finished();
  assert.equal(mails.length, 1);
});

test('for the database, a forgotten password is the same work with and without an account', async (t) => {
  const { browser, signUp, finished, Link } = await startAccounts(t);
  await signUp();
  for (const email of [ASHA.email, 'nobody@example.com']) await browser().post('/password-reset', { email });
  await finished();
  assert.equal(await Link.countDocuments({ purpose: 'reset' }), 2);
});

test('logged out everywhere while changing the password: 401, and not "wrong password"', async (t) => {
  const { accounts, browser, signUp, User } = await startAccounts(t);
  const { id } = await signUp();
  const asha = browser();
  await asha.logIn();
  t.mock.method(accounts, 'changePassword', async () => ({ problem: 'logged_out' }), { times: 1 });
  assert.deepEqual(code(await asha.post('/me/password', { current: ASHA.password, password: NEW })), loggedOut);
  const change = accounts.changePassword(id, ASHA.password, NEW); // two slow hashes: there's plenty of time
  for (let i = 0; i < 20; i++) await User.updateOne({ _id: id }, { $inc: { version: 1 } });
  assert.deepEqual(await change, { problem: 'logged_out' });
  assert.deepEqual(await accounts.changePassword(id, 'wrong', NEW), { problem: 'wrong_password' });
  await User.deleteMany();
  assert.deepEqual(await accounts.changePassword(id, ASHA.password, NEW), { problem: 'logged_out' });
});

test('what may be in a password, a name and an address', async (t) => {
  const { browser, mailed, signUp } = await startAccounts(t);
  const visitor = browser();
  const about = async (path: string, body: object) => { const res = await visitor.post(path, body); assert.deepEqual(code(res), invalid, JSON.stringify(body)); return res.body.error.fields; };

  assert.deepEqual(await about('/signup', {}), { email: 'is missing' });
  assert.deepEqual(await about('/signup', { email: 'asha', admin: true }), { email: 'must be an email address', admin: 'is not a field that can be sent' });
  for (const email of ['a@b', 'a b@example.com', 'a@example.com\nBcc: x@example.com', 'Asha <asha@example.com>', `${'a'.repeat(250)}@example.com`, 7, null, { $ne: '' }]) {
    assert.deepEqual(Object.keys(await about('/signup', { email })), ['email']);
    assert.deepEqual(Object.keys(await about('/password-reset', { email })), ['email']);
  }
  assert.deepEqual(Object.keys(await about('/login', { email: { $gt: '' }, password: { $gt: '' } })), ['email', 'password']);
  assert.deepEqual(await about('/login', { email: ASHA.email, password: 'x'.repeat(1001) }), { password: 'must have at most 1000 characters' });
  assert.deepEqual(await about('/password-reset/finish', { token: { $ne: null }, password: NEW }), { token: 'must be text' });

  await visitor.post('/signup', { email: ASHA.email });
  const token = await mailed();
  for (const [password, message] of [['abcdefghijklmn', /at least 15/], ['😀😁😂🤣😃😄😅', /at least 15/], [`${'abcdef'.repeat(33)}abc`, /at most 200/], ['abcd'.repeat(5), /at least 5 different/], ['chai with ginger \ud83d', /half an emoji/], [123456789012345, /must be text/]] as const) {
    assert.match((await about('/signup/finish', { token, name: 'Asha', password })).password, message);
  }
  await visitor.post('/signup/finish', { token, name: 'Asha', password: `  Cafe\u0301 ${'😀'.repeat(191)} ` }); // 199 characters, with spaces and an accent of its own
  assert.equal((await visitor.logIn(ASHA.email, `  Caf\u00e9 ${'😀'.repeat(191)} `)).status, 200);
  assert.equal((await visitor.logIn(ASHA.email, `Caf\u00e9 ${'😀'.repeat(191)}`)).status, 401);
  assert.equal((await visitor.logIn(ASHA.email, `  Cafe\u0301 ${'😀'.repeat(191)} `)).status, 200); // and the other way of typing it
  await signUp('fifteen@example.com', 'abcdefghijklmno');
  await signUp('five@example.com', 'abcde'.repeat(3), 'x'.repeat(80));
  for (const [name, message] of [['x'.repeat(81), 'must have at most 80 characters'], [' ', 'must not be empty'], ['\u200b', 'must contain a letter or a digit'], ['a\nb', 'must not contain control characters or half an emoji'], [undefined, 'is missing']]) {
    assert.deepEqual(await about('/signup/finish', { token: 'x', name, password: NEW }), { name: message });
  }
});

test('the slow hash: a salt of its own, and the cost is written into it', async () => {
  const [one, two] = await Promise.all([hashPassword(NEW), hashPassword(NEW)]);
  assert.notEqual(one, two);
  assert.match(one, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[\w+/]{22}\$[\w+/]{43}$/);
  assert.deepEqual([await isPassword(NEW, one), await isPassword(`${NEW}.`, one)], [true, false]);
  // Made with other settings, by the argon2 command-line tool's rules: it still has to work after we've raised ours
  const cheap = '$argon2id$v=19$m=64,t=3,p=1$';
  const salt = Buffer.from('sixteen bytes ok');
  const hash = argon2Sync('argon2id', { message: NEW, nonce: salt, memory: 64, passes: 3, parallelism: 1, tagLength: 24 });
  assert.equal(await isPassword(NEW, `${cheap}${salt.toString('base64').replace(/=+$/, '')}$${hash.toString('base64')}`), true);
  await assert.rejects(isPassword(NEW, 'plain text'), /cannot be read/);
});

test('another website can start nothing', async (t) => {
  const { browser, signUp } = await startAccounts(t);
  await signUp();
  const asha = browser();
  await asha.logIn();
  const foreign = [403, 'foreign_site'];
  for (const headers of [{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { origin: 'https://evil.example' }, { origin: 'null' }, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }] as Record<string, string>[]) {
    for (const path of ['/login', '/logout', '/signup', '/signup/finish', '/password-reset', '/password-reset/finish', '/me/password', '/dishes']) assert.deepEqual(code(await asha.post(path, {}, headers)), foreign, path);
    assert.deepEqual(code(await asha.delete('/me/sessions', headers)), foreign);
  }
  assert.equal((await asha.get('/me', { 'sec-fetch-site': 'cross-site' })).status, 200); // reading is fine, and she's still logged in
  for (const headers of [{}, { 'sec-fetch-site': 'same-origin', origin: 'http://127.0.0.1:1' }, { 'sec-fetch-site': 'none' }, { origin: 'http://localhost:3000' }, { origin: 'http://localhost:3000', 'sec-fetch-site': 'same-site' }] as Record<string, string>[]) {
    assert.equal((await asha.post('/logout', undefined, headers)).status, 204, JSON.stringify(headers));
  }
});

test('answers about a person are not kept in any cache, and a customer cannot change the menu', async (t) => {
  const { browser, signUp, send } = await startAccounts(t);
  await signUp();
  const asha = browser();
  for (const res of [await asha.logIn(), await asha.get('/me'), await asha.post('/signup', {}), await asha.post('/password-reset', {}), await asha.post('/logout')]) assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(code(await asha.post('/dishes', { name: 'Free samosa', priceInPaise: 1, vegetarian: true, category: 'snacks' })), loggedOut);
  assert.equal((await send('/dishes')).headers.get('cache-control'), null);
  for (const path of ['/Login', '/login/', '/ME', '/me/', '/me/other']) assert.equal((await send(path)).status, 404, path);
  for (const [path, allowed] of [['/signup', 'POST'], ['/signup/finish', 'POST'], ['/login', 'POST'], ['/logout', 'POST'], ['/me', 'GET, HEAD'], ['/me/password', 'POST'], ['/me/sessions', 'DELETE'], ['/password-reset', 'POST'], ['/password-reset/finish', 'POST']]) {
    const res = await send(path!, 'PUT');
    assert.deepEqual([res.status, res.headers.get('allow')], [405, allowed]);
  }
});
