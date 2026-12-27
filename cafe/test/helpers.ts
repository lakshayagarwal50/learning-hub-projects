import http from 'node:http';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, type TestContext } from 'node:test';
import { createApp } from '../src/app.ts';
import { connect } from '../src/database.ts';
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
export async function serve(t: TestContext, menu: MenuStore, menuKey = KEY) {
  const errors: unknown[] = [];
  const server = http.createServer(createApp({ menu, menuKey, logError: (err) => errors.push(err) }));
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
  return { ...saved, ...await serve(t, await createMenuStore(connection)) };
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

// A store in which everything goes wrong in the same way.
export function brokenStore(problem: unknown): MenuStore {
  const broken = async () => { throw problem; };
  return { listDishes: broken, getDish: broken, createDish: broken, updateDish: broken, deleteDish: broken, listCategories: broken };
}

// The real program, as a process of its own.
export function start(t: TestContext, env: Record<string, string>, file = 'server.ts'): ChildProcess & { stdout: NodeJS.ReadableStream; stderr: NodeJS.ReadableStream } {
  const child = spawn(process.execPath, [path.join(import.meta.dirname, '../src', file)], { env: { ...process.env, MENU_KEY: '', ...env } });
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
