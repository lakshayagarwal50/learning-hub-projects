// Things that more than one test needs.
import { mkdtempSync, rmSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, type TestContext } from 'node:test';
import { createAccounts, type Accounts } from '../src/accounts/accounts.ts';
import type { Mail } from '../src/accounts/mails.ts';
import { accountModels } from '../src/accounts/models.ts';
import { hashPassword } from '../src/accounts/password.ts';
import type { Role } from '../src/accounts/roles.ts';
import type { User } from '../src/accounts/schemas.ts';
import type { Logger } from 'pino';
import type { Google } from '../src/google/client.ts';
import type { IsStolen } from '../src/accounts/stolen.ts';
import { createGoogleLogins } from '../src/google/logins.ts';
import type { Attempts } from '../src/limits.ts';
import { hashToken } from '../src/accounts/token.ts';
import { createApp, type AppParts } from '../src/app.ts';
import { connect } from '../src/database.ts';
import { createHours, type Hours } from '../src/hours/hours.ts';
import { createLater } from '../src/later.ts';
import { menuModels } from '../src/menu/models.ts';
import { createMenuStore, type MenuStore } from '../src/menu/store.ts';
import { createOrders, type Orders } from '../src/orders/orders.ts';
import { createPhotoFolder } from '../src/photos/folder.ts';
import { createPhotos } from '../src/photos/photos.ts';
import { createStaff, type Staff } from '../src/staff/staff.ts';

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

// Session cookies that work without a real login. Tests about the menu don't have to sign up first.
export const MANAGER = 'the-manager';
export const COOK = 'the-cook';
export const GUEST = 'a-guest';
const PEOPLE: Record<string, User> = {
  [MANAGER]: { id: 'm1', name: 'Meera', email: 'meera@cafe.example', role: 'manager' },
  [COOK]: { id: 's1', name: 'Ravi', email: 'ravi@cafe.example', role: 'staff' },
  [GUEST]: { id: 'c1', name: 'Zoya', email: 'zoya@example.com', role: 'customer' },
};
const knownPeople = (): Accounts => ({ ...brokenAccounts(new Error('no accounts here')), whoHas: async (token) => PEOPLE[token] });

const PLENTY = { perVisitor: 10_000, perAccount: 10_000, minutes: 1 }; // the tests about limits set their own

// A real server on a free port, for one test.
export async function serve(t: TestContext, { hours = brokenHours(new Error('no hours here')), orders = brokenOrders(new Error('no orders here')), menu = brokenMenu(new Error('no menu here')), accounts = knownPeople(), staff = brokenStaff(new Error('no staff here')), appUrl = 'http://localhost:3000', ...more }: { hours?: Hours; orders?: Orders; menu?: MenuStore; accounts?: Accounts; staff?: Staff; appUrl?: string } & Partial<Pick<AppParts, 'google' | 'attempts' | 'proxies' | 'log' | 'isReady'>>) {
  const errors: unknown[] = [];
  const logError = (err: unknown) => { errors.push(err); };
  const folder = await mkdtemp(path.join(os.tmpdir(), 'cafe-photos-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const photos = createPhotos({ menu, folder: await createPhotoFolder(folder, logError) });
  const changes: string[] = []; // the log of who has changed what
  const server = http.createServer(createApp({ menu, accounts, staff, hours, orders, photos, appUrl, logError, logChange: (line) => changes.push(line), isReady: async () => true, attempts: PLENTY, ...more }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const { port } = server.address() as AddressInfo;
  return { send: sender(port), port, errors, changes, folder };
}

export async function startCafe(t: TestContext) {
  const { connection } = freshDatabase(t);
  const saved = await fill(connection);
  return { ...saved, ...await serve(t, { menu: await createMenuStore(connection) }) };
}

export function sender(port: number) {
  return async (path: string, method = 'GET', body?: unknown, session: string | null = MANAGER) => {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (session !== null) headers.Cookie = `session=${session}`;
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, redirect: 'manual', headers, body: body === undefined ? null : JSON.stringify(body) });
    const text = await res.text();
    // any: a test looks at whatever comes, and says itself what it should be
    return { status: res.status, headers: res.headers, text, body: (text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : undefined) as any };
  };
}

// A visitor with a slow line: the headers and the first letter of the body arrive now, and the rest when we say so.
export async function slowSender(port: number, path: string, method: string, body: unknown, session: string, more: string[] = []) {
  const text = JSON.stringify(body);
  const socket = net.connect(port, '127.0.0.1');
  let answer = '';
  socket.on('data', (chunk) => { answer += chunk; });
  socket.on('error', () => {});
  await once(socket, 'connect');
  const headers = [`${method} ${path} HTTP/1.1`, 'Host: localhost', 'Connection: close', `Cookie: session=${session}`, 'Content-Type: application/json', `Content-Length: ${text.length}`, ...more];
  socket.write(`${headers.join('\r\n')}\r\n\r\n${text[0]}`);
  return {
    async finish() {
      socket.write(text.slice(1));
      await once(socket, 'close');
      return Number(answer.split(' ')[1]);
    },
    hangUpAfterSending: () => new Promise<void>((done) => { socket.write(text.slice(1), () => { socket.destroy(); done(); }); }),
  };
}

// The café with accounts. Mails end up in a list, and nobody is there yet.
// Slow on purpose, so once is enough. The tests about passwords make their own
let hash: Promise<string> | undefined;
export const ashasHash = () => hash ??= hashPassword(ASHA.password);

export async function startAccounts(t: TestContext, { appUrl = 'http://localhost:3000', sendMail = async () => {}, withMenu = false, google, isStolen = async () => false, ...more }: { isStolen?: IsStolen; google?: Google; attempts?: Attempts; proxies?: number; log?: Logger; appUrl?: string; sendMail?: (mail: Mail) => Promise<void>; withMenu?: boolean } = {}) {
  const { connection } = freshDatabase(t);
  const dishes = withMenu ? (await fill(connection)).dishes : [];
  const mails: Mail[] = [];
  const mailErrors: unknown[] = [];
  const { later, finished } = createLater((err) => mailErrors.push(err));
  t.after(() => Promise.race([finished(), new Promise((done) => setTimeout(done, 1000).unref())])); // before the database is removed
  const parts = { connection, appUrl, later, isStolen, sendMail: async (mail: Mail) => { await sendMail(mail); mails.push(mail); } };
  const accounts = await createAccounts(parts);
  const staff = createStaff(parts);
  const clock = { now: new Date('2026-12-28T06:30:00Z') }; // a Monday, 12:00 in India. Tests may move it
  const now = () => new Date(clock.now);
  const hours = createHours({ connection, timeZone: 'Asia/Kolkata', now });
  const orders = await createOrders({ connection, hours, now });
  const server = await serve(t, { accounts, staff, hours, orders, menu: await createMenuStore(connection), appUrl, google: google && createGoogleLogins({ ...parts, accounts, google }), ...more });

  // The token from the newest mail
  async function mailed() {
    await finished();
    return mails.at(-1)!.text.match(/#token=([\w-]+)/)![1]!;
  }
  async function signUp(email = ASHA.email, password = ASHA.password, name = ASHA.name) {
    assert.equal((await browser(server.port).post('/signup', { email })).status, 202);
    const res = await browser(server.port).post('/signup/finish', { token: await mailed(), name, password });
    assert.equal(res.status, 201);
    return res.body as { id: string; name: string; email: string; role: string };
  }
  const models = accountModels(connection);
  // Somebody with this role, logged in. With a cookie of our own choice, if a test needs to know it
  async function hire(role: Role, name: string = role, token = `${name}-token`) {
    const user = await models.User.create({ name, email: `${name}@cafe.example`, passwordHash: await ashasHash(), role });
    await models.Session.create({ tokenHash: hashToken(token), user: user._id, version: 0, expiresAt: new Date(Date.now() + 60_000) });
    const person = browser(server.port);
    person.jar.cookie = `session=${token}`;
    return Object.assign(person, { id: String(user._id), email: user.email });
  }
  return { ...server, dishes, clock, hours, orders, ...models, hire, accounts, staff, connection, mails, mailErrors, finished, mailed, signUp, browser: () => browser(server.port) };
}

export const ASHA = { name: 'Asha', email: 'asha@example.com', password: 'chai with ginger please' };

// Something like a browser: it keeps the cookie, and sends it along.
export function browser(port: number) {
  const jar = { cookie: '' };
  async function ask(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method, redirect: 'manual', // a test wants to see where it's sent
      headers: { ...(body !== undefined && !(body instanceof FormData) && { 'content-type': 'application/json' }), ...(jar.cookie && { cookie: jar.cookie }), ...headers },
      body: body === undefined ? null : body instanceof FormData ? body : JSON.stringify(body),
    });
    const sets = res.headers.getSetCookie();
    const [set] = sets;
    const kept = new Map(jar.cookie.split('; ').filter(Boolean).map((pair) => [pair.split('=')[0]!, pair]));
    for (const text of sets) {
      const pair = text.split(';')[0]!;
      const name = pair.split('=')[0]!;
      kept.delete(name);
      if (!/Expires=Thu, 01 Jan 1970/.test(text)) kept.set(name, pair);
    }
    jar.cookie = [...kept.values()].join('; ');
    const text = await res.text();
    return { status: res.status, headers: res.headers, set, text, body: (text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : undefined) as any };
  }
  return {
    jar,
    get: (path: string, headers?: Record<string, string>) => ask('GET', path, undefined, headers),
    post: (path: string, body?: unknown, headers?: Record<string, string>) => ask('POST', path, body, headers),
    patch: (path: string, body?: unknown, headers?: Record<string, string>) => ask('PATCH', path, body, headers),
    put: (path: string, body?: unknown, headers?: Record<string, string>) => ask('PUT', path, body, headers),
    delete: (path: string, headers?: Record<string, string>) => ask('DELETE', path, undefined, headers),
    logIn: (email = ASHA.email, password = ASHA.password) => ask('POST', '/login', { email, password }),
  };
}

export function brokenAccounts(problem: unknown): Accounts {
  const broken = async () => { throw problem; };
  return { requestSignup: broken, finishSignup: broken, logIn: broken, startSession: broken, logOut: broken, whoHas: broken, changePassword: broken, logOutEverywhere: broken, requestReset: broken, finishReset: broken };
}

export function brokenStaff(problem: unknown): Staff {
  const broken = async () => { throw problem; };
  return { list: broken, add: broken, change: broken, remove: broken };
}

export function brokenHours(problem: unknown): Hours {
  const broken = async () => { throw problem; };
  return { get: broken, set: broken };
}

export function brokenOrders(problem: unknown): Orders {
  const broken = async () => { throw problem; };
  return { place: broken, list: broken, get: broken, change: broken, blocked: broken, unblock: broken };
}

export const everyDay = (hours: { opens: string; closes: string } | null) =>
  Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((day) => [day, hours]));

// A menu in which everything goes wrong in the same way.
export function brokenMenu(problem: unknown): MenuStore {
  const broken = async () => { throw problem; };
  return { listDishes: broken, getDish: broken, createDish: broken, updateDish: broken, setPhoto: broken, deleteDish: broken, listCategories: broken };
}

// The real program, as a process of its own.
// The tests start the program again and again. So Node may keep what it has compiled
const NODE_COMPILE_CACHE = path.join(os.tmpdir(), 'cafe-compiled');

export function start(t: TestContext, env: Record<string, string>, file = 'server.ts', args: string[] = []): ChildProcess & { stdout: NodeJS.ReadableStream; stderr: NodeJS.ReadableStream } {
  const PHOTOS_FOLDER = mkdtempSync(path.join(os.tmpdir(), 'cafe-photos-'));
  t.after(() => rmSync(PHOTOS_FOLDER, { recursive: true, force: true }));
  const child = spawn(process.execPath, [path.join(import.meta.dirname, '../src', file), ...args], { env: { ...process.env, NODE_COMPILE_CACHE, APP_URL: '', STOLEN_PASSWORDS: 'off', PHOTOS_FOLDER, ...env } });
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
