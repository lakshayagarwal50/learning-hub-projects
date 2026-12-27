import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, type TestContext } from 'node:test';
import { createAccounts, type Accounts } from '../src/accounts/accounts.ts';
import type { Mail } from '../src/accounts/mails.ts';
import { accountModels } from '../src/accounts/models.ts';
import { createApp } from '../src/app.ts';
import { connect } from '../src/database.ts';
import { createLater } from '../src/later.ts';
import { menuModels } from '../src/menu/models.ts';
import { createMenuStore, type MenuStore } from '../src/menu/store.ts';

// Tests never touch your real menu: each one gets a database of its own, and removes it afterwards.
const mongo = process.env.TEST_MONGODB_URL || 'mongodb://127.0.0.1:27017';
export const onAtlas = mongo.startsWith('mongodb+srv:');
const main = await connect(mongo).catch((err: Error) => {
  throw new Error(`The tests need MongoDB at ${new URL(mongo).host}. See README.md. (${err.message})`);
});
after(() => main.close());

export function freshDatabase(t: TestContext) {
  const name = `cafe_test_${randomUUID().slice(0, 13)}`; // short: free Atlas clusters allow 38 bytes
  const connection = main.useDb(name);
  t.after(() => connection.dropDatabase());
  const url = new URL(mongo);
  url.pathname = name;
  return { connection, url: url.href };
}

// A small menu. The order in which it's saved is not the order in which it has to come out,
// and chicken comes before Paneer only if capital letters don't count.
export async function fill(connection: ReturnType<typeof freshDatabase>['connection']) {
  const { Category, Dish } = menuModels(connection);
  await Promise.all([Category.init(), Dish.init()]);
  const drinks = await Category.create({ slug: 'drinks', name: 'Drinks', position: 2 });
  const snacks = await Category.create({ slug: 'snacks', name: 'Snacks', position: 1 });
  const dishes = await Dish.create([
    { name: 'tea', description: 'With ginger. 100% fresh (really)', priceInPaise: 1500, vegetarian: true, category: drinks._id },
    { name: 'samosa', description: 'With potato', priceInPaise: 2500, vegetarian: true, category: snacks._id },
    { name: 'chicken roll', description: 'Spicy', priceInPaise: 9000, vegetarian: false, soldOut: true, category: snacks._id },
    { name: 'Paneer roll', description: 'With café sauce', priceInPaise: 8000, vegetarian: true, soldOut: true, category: snacks._id },
  ]);
  return { Category, Dish, drinks, snacks, dishes };
}

export const KEY = 'only-for-the-tests-0123456789';

// A real server on a free port, for one test.
export async function serve(t: TestContext, { menu = brokenMenu(new Error('no menu here')), accounts = brokenAccounts(new Error('no accounts here')), appUrl = 'http://localhost:3000' }: { menu?: MenuStore; accounts?: Accounts; appUrl?: string }, menuKey = KEY) {
  const errors: unknown[] = [];
  const server = http.createServer(createApp({ menu, accounts, appUrl, menuKey, logError: (err) => errors.push(err) }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const { port } = server.address() as AddressInfo;
  return { send: sender(port), port, errors };
}

export async function startCafe(t: TestContext) {
  const { connection } = freshDatabase(t);
  const saved = await fill(connection);
  return { ...saved, ...await serve(t, { menu: await createMenuStore(connection) }) };
}

export function sender(port: number) {
  return async (path: string, method = 'GET', body?: unknown, key: string | null = KEY) => {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (key !== null) headers.Authorization = `Bearer ${key}`;
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers, body: body === undefined ? null : JSON.stringify(body) });
    const text = await res.text();
    // any: a test looks at whatever comes, and says itself what it should be
    return { status: res.status, headers: res.headers, text, body: (text ? JSON.parse(text) : undefined) as any };
  };
}

// The café with accounts. Mails end up in a list, and nobody is there yet.
export async function startAccounts(t: TestContext, { appUrl = 'http://localhost:3000', sendMail = async () => {} }: { appUrl?: string; sendMail?: (mail: Mail) => Promise<void> } = {}) {
  const { connection } = freshDatabase(t);
  const mails: Mail[] = [];
  const mailErrors: unknown[] = [];
  const { later, finished } = createLater((err) => mailErrors.push(err));
  t.after(() => Promise.race([finished(), new Promise((done) => setTimeout(done, 1000).unref())])); // before the database is removed
  const accounts = await createAccounts({ connection, appUrl, later, sendMail: async (mail) => { await sendMail(mail); mails.push(mail); } });
  const server = await serve(t, { accounts, menu: await createMenuStore(connection), appUrl });

  // The token from the newest mail
  async function mailed() {
    await finished();
    return mails.at(-1)!.text.match(/#token=([\w-]+)/)![1]!;
  }
  async function signUp(email = ASHA.email, password = ASHA.password, name = ASHA.name) {
    assert.equal((await browser(server.port).post('/signup', { email })).status, 202);
    const res = await browser(server.port).post('/signup/finish', { token: await mailed(), name, password });
    assert.equal(res.status, 201);
    return res.body as { id: string; name: string; email: string };
  }
  return { ...server, ...accountModels(connection), accounts, connection, mails, mailErrors, finished, mailed, signUp, browser: () => browser(server.port) };
}

export const ASHA = { name: 'Asha', email: 'asha@example.com', password: 'chai with ginger please' };

// Something like a browser: it keeps the cookie, and sends it along.
export function browser(port: number) {
  const jar = { cookie: '' };
  async function ask(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(jar.cookie && { cookie: jar.cookie }), ...headers },
      body: body === undefined ? null : JSON.stringify(body),
    });
    const [set] = res.headers.getSetCookie();
    if (set) jar.cookie = /Expires=Thu, 01 Jan 1970/.test(set) ? '' : set.split(';')[0]!;
    const text = await res.text();
    return { status: res.status, headers: res.headers, set, text, body: (text ? JSON.parse(text) : undefined) as any };
  }
  return {
    jar,
    get: (path: string, headers?: Record<string, string>) => ask('GET', path, undefined, headers),
    post: (path: string, body?: unknown, headers?: Record<string, string>) => ask('POST', path, body, headers),
    delete: (path: string, headers?: Record<string, string>) => ask('DELETE', path, undefined, headers),
    logIn: (email = ASHA.email, password = ASHA.password) => ask('POST', '/login', { email, password }),
  };
}

export function brokenAccounts(problem: unknown): Accounts {
  const broken = async () => { throw problem; };
  return { requestSignup: broken, finishSignup: broken, logIn: broken, logOut: broken, whoHas: broken, changePassword: broken, logOutEverywhere: broken, requestReset: broken, finishReset: broken };
}

// A menu in which everything goes wrong in the same way.
export function brokenMenu(problem: unknown): MenuStore {
  const broken = async () => { throw problem; };
  return { listDishes: broken, getDish: broken, createDish: broken, updateDish: broken, deleteDish: broken, listCategories: broken };
}

// The real program, as a process of its own.
export function start(t: TestContext, env: Record<string, string>, file = 'server.ts'): ChildProcess & { stdout: NodeJS.ReadableStream; stderr: NodeJS.ReadableStream } {
  const child = spawn(process.execPath, [path.join(import.meta.dirname, '../src', file)], { env: { ...process.env, MENU_KEY: '', APP_URL: '', ...env } });
  t.after(() => child.kill('SIGKILL'));
  return child;
}

export async function portOf(child: ReturnType<typeof start>): Promise<number> {
  for (;;) { // it may have something else to say first
    const [lines] = await once(child.stdout, 'data');
    const port = String(lines).match(/:(\d+)\s*$/)?.[1];
    if (port) return Number(port);
  }
}
