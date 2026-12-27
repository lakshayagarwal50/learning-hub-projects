// Signing in with Google: the way there and back, and everybody who'd like to get in on the way.
import { describe, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createEmulator } from 'emulate';
import { createGoogle, GoogleUnavailable, type Google, type Person } from '../src/google/client.ts';
import { googleModels } from '../src/google/models.ts';
import { ASHA, startAccounts } from './helpers.ts';

const APP = 'http://localhost:3000';
const BACK = `${APP}/login/google/callback`;
const base64 = (value: unknown) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
const pair = () => generateKeyPairSync('rsa', { modulusLength: 2048 });
const [ours, theirs] = [pair(), pair()];
const secrets = { state: 's', nonce: 'n', verifier: 'v'.repeat(43) };

// A Google that we can make lie: it says exactly what a test wants.
async function liar(t: TestContext) {
  const says = { claims: {} as object, header: {} as object, key: ours.privateKey, kid: 'k1', status: 200, answer: undefined as unknown, issuer: undefined as string | undefined, keysAsked: 0, noKeys: false, discoveries: 0, sendOn: undefined as string | undefined, form: new URLSearchParams() };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const json = (value: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value)); };
    if (req.url === '/.well-known/openid-configuration') {
      says.discoveries++;
      return json({ issuer: says.issuer ?? url, authorization_endpoint: `${url}/auth`, token_endpoint: `${url}/token`, jwks_uri: `${url}/keys` });
    }
    if (req.url === '/keys') {
      says.keysAsked++;
      if (says.noKeys) return json({ error: 'slow down' }, 429);
      return json({ keys: [{ ...ours.publicKey.export({ format: 'jwk' }), kid: says.kid }] });
    }
    says.form = new URLSearchParams(body);
    if (says.sendOn) return void res.writeHead(307, { location: says.sendOn }).end(); // 307: send the same thing there
    if (says.status !== 200 || says.answer !== undefined) return json(says.answer ?? {}, says.status);
    const now = Math.floor(Date.now() / 1000);
    const text = `${base64({ alg: 'RS256', kid: says.kid, ...says.header })}.${base64({ iss: url, aud: 'cafe', exp: now + 60, nonce: 'n', sub: 'g1', email: 'asha@example.com', email_verified: true, name: 'Asha', ...says.claims })}`;
    json({ id_token: `${text}.${sign('RSA-SHA256', Buffer.from(text), says.key).toString('base64url')}` });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const clock = { now: Date.now() };
  const google = createGoogle({ issuer: url, clientId: 'cafe', clientSecret: 'secret' }, BACK, () => clock.now);
  return { says, url, clock, google, whoIs: () => google.whoIs({ code: 'c', nonce: 'n', verifier: secrets.verifier }) };
}

describe('the ticket from Google', () => {
  test('the way there has everything in it, but not the secret itself', async (t) => {
    const { google, url } = await liar(t);
    const there = new URL(await google.loginUrl(secrets));
    assert.equal(there.origin + there.pathname, `${url}/auth`);
    assert.deepEqual(Object.fromEntries(there.searchParams), {
      client_id: 'cafe', response_type: 'code', scope: 'openid email profile', redirect_uri: BACK, state: 's', nonce: 'n',
      code_challenge: createHash('sha256').update(secrets.verifier).digest('base64url'), code_challenge_method: 'S256',
    });
  });

  test('a good ticket says who it is. The code goes there with both secrets', async (t) => {
    const { whoIs, says } = await liar(t);
    assert.deepEqual(await whoIs(), { googleId: 'g1', email: 'asha@example.com', emailVerified: true, name: 'Asha' });
    assert.deepEqual(Object.fromEntries(says.form), { grant_type: 'authorization_code', code: 'c', redirect_uri: BACK, client_id: 'cafe', client_secret: 'secret', code_verifier: secrets.verifier });
    says.claims = { email_verified: 'true', name: undefined };
    assert.deepEqual(await whoIs(), { googleId: 'g1', email: 'asha@example.com', emailVerified: true, name: '' });
    says.claims = { email_verified: undefined };
    assert.equal((await whoIs())!.emailVerified, false);
    says.claims = { email_verified: false };
    assert.equal((await whoIs())!.emailVerified, false);
    says.claims = { email_verified: 'false' }; // text, which counts as true in JavaScript
    assert.equal(await whoIs(), undefined);
  });

  test('every forged ticket is refused', async (t) => {
    const { whoIs, says } = await liar(t);
    for (const claims of [{ iss: 'https://evil.example' }, { aud: 'another-shop' }, { nonce: 'other' }, { nonce: undefined }, { sub: '' }, { sub: undefined }, { exp: undefined }]) {
      says.claims = claims;
      assert.equal(await whoIs(), undefined, JSON.stringify(claims));
    }
    says.claims = {};
    for (const header of [{ alg: 'none' }, { alg: 'HS256' }, { kid: undefined }, { kid: 'unknown' }]) {
      says.header = header;
      assert.equal(await whoIs(), undefined, JSON.stringify(header));
    }
    says.header = {};
    says.key = theirs.privateKey; // signed, but not by Google
    assert.equal(await whoIs(), undefined);
    for (const answer of [{}, { id_token: 1 }, { id_token: '' }, { id_token: 'a.b' }, { id_token: 'a.b.c' }, { id_token: 'a.b.c.d' }]) {
      says.answer = answer;
      assert.equal(await whoIs(), undefined, JSON.stringify(answer));
    }
  });

  test('a ticket runs out, to the second', async (t) => {
    const { whoIs, says, clock } = await liar(t);
    const exp = Math.floor(clock.now / 1000) + 60;
    says.claims = { exp };
    clock.now = exp * 1000 - 1;
    assert.ok(await whoIs());
    clock.now = exp * 1000;
    assert.equal(await whoIs(), undefined);
  });

  test('addresses and keys are asked for once. Again only for a new key', async (t) => {
    const { whoIs, says } = await liar(t);
    await whoIs();
    await whoIs();
    assert.deepEqual([says.discoveries, says.keysAsked], [1, 1]);
    says.kid = 'k2';
    assert.ok(await whoIs());
    assert.deepEqual([says.discoveries, says.keysAsked], [1, 2]);
    says.header = { kid: 'k1' }; // a key that Google has withdrawn
    assert.equal(await whoIs(), undefined);
  });

  test('Google says "too many requests": that is not our mistake', async (t) => {
    const server = http.createServer((req, res) => { res.writeHead(429, { 'content-type': 'application/json' }).end('{"error":"slow down"}'); });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const busy = createGoogle({ issuer: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, clientId: 'a', clientSecret: 'b' }, BACK);
    await assert.rejects(busy.loginUrl(secrets), GoogleUnavailable);
    const { whoIs, says } = await liar(t);
    says.noKeys = true;
    await assert.rejects(whoIs(), GoogleUnavailable);
  });

  test('our secret goes to Google, and nowhere else, even if somebody sends us on', async (t) => {
    const { whoIs, says } = await liar(t);
    let reached = 0;
    const elsewhere = http.createServer((req, res) => { reached++; res.end('{}'); }).listen(0, '127.0.0.1');
    await once(elsewhere, 'listening');
    t.after(() => elsewhere.close());
    says.sendOn = `http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}/`;
    await assert.rejects(whoIs(), GoogleUnavailable);
    assert.equal(reached, 0);
  });

  test('a wrong code is the visitor\'s problem. Everything else is ours', async (t) => {
    const { whoIs, says, url } = await liar(t);
    [says.status, says.answer] = [400, { error: 'invalid_grant' }];
    assert.equal(await whoIs(), undefined);
    [says.status, says.answer] = [401, { error: 'invalid_client' }];
    await assert.rejects(whoIs(), (err) => err instanceof GoogleUnavailable && /invalid_client/.test(err.message));
    [says.status, says.answer] = [500, { error: 'invalid_grant' }];
    await assert.rejects(whoIs(), GoogleUnavailable);
    says.answer = { error: 'invalid_grant' };
    says.issuer = 'https://evil.example';
    const other = createGoogle({ issuer: url, clientId: 'cafe', clientSecret: 'secret' }, BACK);
    await assert.rejects(other.loginUrl(secrets), (err) => err instanceof GoogleUnavailable && /GOOGLE_ISSUER/.test(err.message));
    says.issuer = undefined;
    assert.ok(await other.loginUrl(secrets)); // one bad moment doesn't last for ever
  });
});

// The café, with a Google that sends whoever the test wants
async function startCafe(t: TestContext, more: Parameters<typeof startAccounts>[1] = {}) {
  const asked: { state: string; nonce: string; verifier: string }[] = [];
  const answers: { code: string; nonce: string; verifier: string }[] = [];
  const says = { person: { googleId: 'g1', email: 'asha@example.com', emailVerified: true, name: 'Asha' } as Person | undefined, problem: undefined as unknown };
  const google: Google = {
    loginUrl: async (secrets) => { if (says.problem) throw says.problem; asked.push(secrets); return `https://google.example/?state=${secrets.state}`; },
    whoIs: async (answer) => { if (says.problem) throw says.problem; answers.push(answer); return says.person; },
  };
  const cafe = await startAccounts(t, { google, ...more });
  const GoogleStep = googleModels(cafe.connection).GoogleStep;
  // To Google and back
  async function visit(who = cafe.browser(), code = 'code') {
    const there = await who.get('/login/google');
    assert.equal(there.status, 303);
    const state = new URL(there.headers.get('location')!).searchParams.get('state')!;
    const back = `/login/google/callback?state=${state}&code=${code}`;
    return { who, there, back, state, res: await who.get(back) };
  }
  const to = (res: { status: number; headers: Headers }) => { assert.equal(res.status, 303); return res.headers.get('location'); };
  return { ...cafe, says, asked, answers, visit, to, GoogleStep };
}
const appUrl = APP;

describe('the café and Google', () => {
  test('somebody new gets an account without a password, and is logged in', async (t) => {
    const { visit, to, User, asked, answers, GoogleStep } = await startCafe(t);
    const { who, res, there } = await visit();
    assert.equal(to(res), `${appUrl}/`);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.match(there.set!, /^google=[\w-]{43}; Max-Age=600; Path=\/; Expires=[^;]+; HttpOnly; SameSite=Lax$/);
    const me = (await who.get('/me')).body;
    assert.deepEqual({ ...me, id: 0 }, { id: 0, name: 'Asha', email: 'asha@example.com', role: 'customer' });
    const saved = await User.findOne().select('+passwordHash').lean();
    assert.deepEqual([saved!.googleId, saved!.passwordHash], ['g1', undefined]);
    assert.ok(!who.jar.cookie.includes('google='));
    // the same secrets come along on the way back, and are gone afterwards
    assert.deepEqual(answers, [{ code: 'code', nonce: asked[0]!.nonce, verifier: asked[0]!.verifier }]);
    assert.equal(new Set(Object.values(asked[0]!)).size, 3);
    assert.equal(await GoogleStep.countDocuments(), 0);
  });

  test('Google\'s number decides, and not the address', async (t) => {
    const { visit, says, User } = await startCafe(t);
    const { who } = await visit();
    const { id } = (await who.get('/me')).body;
    says.person = { googleId: 'g1', email: 'new@example.com', emailVerified: false, name: 'New name' };
    const again = await visit();
    assert.deepEqual((await again.who.get('/me')).body, { id, name: 'Asha', email: 'asha@example.com', role: 'customer' });
    assert.equal(await User.countDocuments(), 1);
  });

  test('an address that Google hasn\'t checked is worth nothing', async (t) => {
    const { visit, to, says, User } = await startCafe(t);
    says.person!.emailVerified = false;
    assert.equal(to((await visit()).res), `${appUrl}/login?problem=unverified_email`);
    says.person = { ...says.person!, emailVerified: true, email: 'not an address' };
    assert.equal(to((await visit()).res), `${appUrl}/login?problem=unverified_email`);
    assert.equal(await User.countDocuments(), 0);
  });

  test('a name that we can\'t use doesn\'t keep anybody out', async (t) => {
    const { visit, says } = await startCafe(t);
    says.person!.name = '';
    says.person!.email = ' Asha@Example.com';
    const { body } = await (await visit()).who.get('/me');
    assert.deepEqual([body.name, body.email], ['Guest', 'asha@example.com']);
  });

  test('a caught address is worthless without the browser it belongs to', async (t) => {
    const { visit, to, browser, answers } = await startCafe(t);
    const asha = browser();
    const there = await asha.get('/login/google');
    const state = new URL(there.headers.get('location')!).searchParams.get('state')!;
    const back = `/login/google/callback?state=${state}&code=c`;
    const thief = browser();
    assert.equal(to(await thief.get(back)), `${appUrl}/login?problem=failed`);
    thief.jar.cookie = `google=${state}`; // what they've seen in the address
    assert.equal(to(await thief.get(back)), `${appUrl}/login?problem=failed`);
    const other = await visit(); // with their own way to Google
    other.who.jar.cookie = (await other.who.get('/login/google')).set!.split(';')[0]!;
    assert.equal(to(await other.who.get(back)), `${appUrl}/login?problem=failed`);
    assert.equal(answers.length, 1); // Google was never asked for the thief
    assert.equal(to(await asha.get(back)), `${appUrl}/`);
  });

  test('the way back works once, and for ten minutes', async (t) => {
    const { visit, to, browser, GoogleStep, answers } = await startCafe(t);
    const { who, back, there } = await visit();
    who.jar.cookie = there.set!.split(';')[0]!;
    assert.equal(to(await who.get(back)), `${appUrl}/login?problem=failed`);
    assert.equal(answers.length, 1);
    const late = browser();
    const { headers } = await late.get('/login/google');
    const [step] = await GoogleStep.find().lean();
    assert.ok(Math.abs(step!.expiresAt.getTime() - Date.now() - 600_000) < 10_000);
    await GoogleStep.updateMany({}, { expiresAt: new Date(Date.now() - 1) });
    assert.equal(to(await late.get(`/login/google/callback?state=${new URL(headers.get('location')!).searchParams.get('state')}&code=c`)), `${appUrl}/login?problem=failed`);
  });

  test('cancelled, no code, a wrong code, or no Google at all', async (t) => {
    const { to, browser, says, errors, User } = await startCafe(t);
    const back = async (query: string) => {
      const who = browser();
      const state = new URL((await who.get('/login/google')).headers.get('location')!).searchParams.get('state');
      const res = await who.get(`/login/google/callback?state=${state}${query}`);
      assert.equal(who.jar.cookie, ''); // tidied up
      return to(res);
    };
    assert.equal(await back('&error=access_denied'), `${appUrl}/login?problem=cancelled`);
    assert.equal(await back('&error=server_error'), `${appUrl}/login?problem=failed`);
    assert.equal(await back(''), `${appUrl}/login?problem=failed`);
    assert.equal(await back('&code=a&code=b'), `${appUrl}/login?problem=failed`);
    says.person = undefined;
    assert.equal(await back('&code=c'), `${appUrl}/login?problem=failed`);
    assert.equal(errors.length, 0);

    const who = browser();
    const state = new URL((await who.get('/login/google')).headers.get('location')!).searchParams.get('state');
    says.problem = new GoogleUnavailable('gone');
    assert.equal(to(await who.get(`/login/google/callback?state=${state}&code=c`)), `${appUrl}/login?problem=google_unavailable`);
    assert.equal(to(await browser().get('/login/google')), `${appUrl}/login?problem=google_unavailable`);
    assert.deepEqual(errors, [says.problem, says.problem]);
    says.problem = new Error('a bug');
    assert.equal((await browser().get('/login/google')).status, 500);
    assert.equal(await User.countDocuments(), 0);
  });

  test('two tabs at the same moment: one account', async (t) => {
    const { says, User, browser, to } = await startCafe(t);
    const people = await Promise.all([1, 2, 3, 4].map(async () => {
      const who = browser();
      const state = new URL((await who.get('/login/google')).headers.get('location')!).searchParams.get('state');
      return { who, back: `/login/google/callback?state=${state}&code=c` };
    }));
    says.person = { ...says.person! };
    for (const res of await Promise.all(people.map(({ who, back }) => who.get(back)))) assert.ok([`${appUrl}/`, `${appUrl}/connect-google`].includes(to(res)!));
    assert.equal(await User.countDocuments(), 1);
  });

  test('another website can neither start it nor use up our tries', async (t) => {
    const { browser, to, signUp, asked } = await startCafe(t, { attempts: { perVisitor: 5, perAccount: 100, minutes: 1 } });
    await signUp('zoya@example.com'); // two tries
    const zoya = browser();
    await zoya.logIn('zoya@example.com');
    for (const site of ['cross-site', 'same-site', 'cross-site', 'cross-site']) {
      const res = await zoya.get('/login/google', { 'sec-fetch-site': site });
      assert.deepEqual([to(res), res.set], [`${appUrl}/login`, undefined]);
    }
    assert.equal(asked.length, 0);
    for (const site of ['same-origin', 'none']) assert.match(to(await zoya.get('/login/google', { 'sec-fetch-site': site }))!, /google\.example/);
    assert.equal((await zoya.get('/login/google')).status, 429);
  });

  test('two tabs: the second one still gets in', async (t) => {
    const { browser, to } = await startCafe(t);
    const who = browser();
    const [one, two] = [await who.get('/login/google'), await who.get('/login/google')].map(({ headers }) => `/login/google/callback?state=${new URL(headers.get('location')!).searchParams.get('state')}&code=c`);
    assert.equal(to(await who.get(one!)), `${appUrl}/login?problem=failed`);
    assert.equal(to(await who.get(two!)), `${appUrl}/`);
  });

  test('a session from before is over, for the browser and for us', async (t) => {
    const { visit, signUp, browser, says } = await startCafe(t);
    await signUp('zoya@example.com');
    const zoya = browser();
    await zoya.logIn('zoya@example.com');
    const old = zoya.jar.cookie;
    says.person!.googleId = 'g2';
    await visit(zoya);
    assert.equal((await zoya.get('/me')).body.email, 'asha@example.com');
    const thief = browser();
    thief.jar.cookie = old;
    assert.equal((await thief.get('/me')).status, 401);
  });
});

describe('the address has an account already', () => {
  async function almost(t: TestContext) {
    const cafe = await startCafe(t);
    const user = await cafe.signUp();
    const { who, res } = await cafe.visit();
    assert.equal(cafe.to(res), `${appUrl}/connect-google`);
    const connect = (password: string, browser = who) => browser.post('/login/google/connect', { password });
    return { ...cafe, user, who, connect };
  }

  test('whoever owes us a password cannot pretend to be just back from Google', async (t) => {
    const { who, to, answers } = await almost(t);
    const token = /google=([\w-]+)/.exec(who.jar.cookie)![1]!;
    const state = createHash('sha256').update(token).digest('base64url');
    assert.equal(to(await who.get(`/login/google/callback?state=${state}&code=code`)), `${appUrl}/login?problem=failed`);
    assert.equal(answers.length, 1); // Google isn't even asked again
  });

  test('its password connects the two, and is needed only once', async (t) => {
    const { who, connect, user, visit, to, User, GoogleStep, mails, finished } = await almost(t);
    assert.equal((await who.get('/me')).status, 401); // not in yet
    const wrong = await connect('wrong');
    assert.deepEqual([wrong.status, wrong.body.error.code], [403, 'wrong_password']);
    assert.equal((await User.findOne().lean())!.googleId, undefined);
    const right = await connect(ASHA.password); // a typing mistake isn't the end
    assert.deepEqual([right.status, right.body], [200, user]);
    assert.deepEqual((await who.get('/me')).body, user);
    assert.ok(!who.jar.cookie.includes('google='));
    assert.equal(await GoogleStep.countDocuments(), 0);
    const next = await visit();
    assert.equal(to(next.res), `${appUrl}/`);
    assert.deepEqual((await next.who.get('/me')).body, user);
    assert.equal((await next.who.logIn()).status, 200); // the password goes on working
    await finished();
    assert.deepEqual([mails.at(-1)!.to, mails.length], [ASHA.email, 2]); // the one for signing up, and one about Google
    assert.match(mails.at(-1)!.text, /connected with a Google account[^]*\/forgotten-password/);
  });

  test('not without the way over Google, not too late, and not after a new password', async (t) => {
    const { connect, browser, GoogleStep, User, who, Session } = await almost(t);
    const stranger = await connect(ASHA.password, browser());
    assert.deepEqual([stranger.status, stranger.body.error.code], [400, 'invalid_link']);
    const [step] = await GoogleStep.find().lean();
    assert.ok(Math.abs(step!.expiresAt.getTime() - Date.now() - 600_000) < 10_000);
    await User.updateOne({}, { $inc: { version: 1 } });
    assert.equal((await connect(ASHA.password)).body.error.code, 'invalid_link');
    await User.updateOne({}, { $inc: { version: -1 } });
    await GoogleStep.updateOne({}, { expiresAt: new Date(Date.now() - 1) });
    assert.equal((await connect(ASHA.password)).body.error.code, 'invalid_link');
    assert.equal((await User.findOne().lean())!.googleId, undefined);
    assert.equal(await Session.countDocuments(), 0);
    const login = browser(); // the cookie for the way there is no cookie for connecting
    login.jar.cookie = (await login.get('/login/google')).set!.split(';')[0]!;
    assert.equal((await connect(ASHA.password, login)).body.error.code, 'invalid_link');
    assert.equal((await who.post('/login/google/connect', {})).status, 400);
  });

  test('logged out everywhere at that very moment: not connected, and not logged in', async (t) => {
    const { connect, User, Session } = await almost(t);
    const { create } = Session;
    Session.create = (async (...args: any[]) => { // between the right password and the last step
      const made = await (create as any).apply(Session, args);
      await User.updateOne({}, { $inc: { version: 1 } });
      return made;
    }) as any;
    const res = await connect(ASHA.password);
    assert.deepEqual([res.status, res.body.error.code], [400, 'invalid_link']);
    assert.equal((await User.findOne().lean())!.googleId, undefined);
    assert.equal(await Session.countDocuments(), 0);
  });

  test('ten passwords, and then the way over Google again', async (t) => {
    const { connect } = await almost(t);
    const seen = [];
    for (let i = 0; i < 10; i++) seen.push((await connect('wrong')).status);
    assert.deepEqual(seen, Array(10).fill(403));
    assert.equal((await connect(ASHA.password)).body.error.code, 'invalid_link');
  });

  test('the Google account has got a café account of its own in the meantime', async (t) => {
    const { connect, says, visit, Session, errors } = await almost(t);
    says.person!.email = 'other@example.com';
    await visit();
    const before = await Session.countDocuments();
    assert.equal((await connect(ASHA.password)).body.error.code, 'invalid_link');
    assert.equal(await Session.countDocuments(), before);
    assert.deepEqual(errors, []);
  });

  test('a new owner of the address: with the new password, the old one is out, with Google, too', async (t) => {
    const { visit, browser, mailed, to } = await startCafe(t);
    await visit();
    await browser().post('/password-reset', { email: ASHA.email });
    await browser().post('/password-reset/finish', { token: await mailed(), password: ASHA.password });
    const old = await visit();
    assert.equal(to(old.res), `${appUrl}/connect-google`);
    assert.equal((await old.who.get('/me')).status, 401);
    const { status } = await old.who.post('/login/google/connect', { password: ASHA.password });
    assert.equal(status, 200); // whoever knows the password may connect again
    await old.who.post('/me/password', { current: ASHA.password, password: `${ASHA.password}!` });
    assert.equal(to((await visit()).res), `${appUrl}/`); // changing it, logged in, isn't a new owner
  });

  test('an account from Google can get a password by mail, and has none until then', async (t) => {
    const { visit, browser, mailed } = await startCafe(t);
    const { who } = await visit();
    assert.equal((await browser().logIn(ASHA.email, '')).status, 401);
    assert.equal((await browser().logIn()).status, 401);
    assert.equal((await who.post('/me/password', { current: 'x', password: ASHA.password })).status, 403);
    await browser().post('/password-reset', { email: ASHA.email });
    assert.equal((await browser().post('/password-reset/finish', { token: await mailed(), password: ASHA.password })).status, 204);
    assert.equal((await browser().logIn()).status, 200);
  });
});

test('all the way with the stand-in. A stolen code is worthless without our secret (PKCE)', async (t) => {
  const standIn = await createEmulator({ service: 'google', port: 0, seed: { google: {
    users: [{ email: 'asha@example.com', name: 'Asha' }], oauth_clients: [{ client_id: 'cafe', client_secret: 'secret', redirect_uris: [BACK] }],
  } } });
  t.after(() => standIn.close());
  const google = createGoogle({ issuer: standIn.url, clientId: 'cafe', clientSecret: 'secret' }, BACK);
  const cafe = await startAccounts(t, { google });

  // Clicks on "Asha" on the stand-in's page
  async function click(url: string) {
    const page = await (await fetch(url)).text();
    const form = page.split('<form').find((text) => text.includes('value="asha@example.com"'))!;
    const fields = [...form.matchAll(/name="(\w+)" value="([^"]*)"/g)].map(([, name, value]) => [name!, value!.replaceAll('&amp;', '&')]);
    const res = await fetch(`${standIn.url}/o/oauth2/v2/auth/callback`, { method: 'POST', body: new URLSearchParams(fields), redirect: 'manual' });
    return new URL(res.headers.get('location')!);
  }
  const asha = cafe.browser();
  const back = await click((await asha.get('/login/google')).headers.get('location')!);
  assert.equal(back.origin + back.pathname, BACK);
  assert.equal((await asha.get(back.pathname + back.search)).headers.get('location'), `${APP}/`);
  assert.equal((await asha.get('/me')).body.email, 'asha@example.com');

  const stolen = (await click(await google.loginUrl(secrets))).searchParams.get('code')!;
  assert.equal(await google.whoIs({ code: stolen, nonce: 'n', verifier: 'x'.repeat(43) }), undefined);
  const fresh = (await click(await google.loginUrl(secrets))).searchParams.get('code')!;
  assert.equal((await google.whoIs({ code: fresh, nonce: 'n', verifier: secrets.verifier }))!.email, 'asha@example.com');
});

test('without the settings, there is no Google', async (t) => {
  const { browser } = await startAccounts(t);
  assert.equal((await browser().get('/login/google')).status, 404);
});
