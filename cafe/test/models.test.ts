// What the database lets in, and what it doesn't.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '../src/database.ts';
import { menuModels } from '../src/menu/models.ts';
import { seedMenu } from '../src/menu/sample.ts';
import { createMenuStore } from '../src/menu/store.ts';
import { cable } from './cable.ts';
import { fill, freshDatabase, onAtlas } from './helpers.ts';

const isRefusal = (err: Error) => ['ValidationError', 'StrictModeError'].includes(err.name);

test('dishes that are not dishes are refused', async (t) => {
  const { Dish, snacks } = await fill(freshDatabase(t).connection);
  const good = { name: 'idli', description: 'x', priceInPaise: 4000, vegetarian: true, category: snacks._id };
  const wrong: Record<string, unknown>[] = [
    { name: undefined }, { name: '' }, { name: '   ' }, { name: 'x'.repeat(81) },
    { description: 'x'.repeat(301) }, { description: null }, { soldOut: null },
    { priceInPaise: undefined }, { priceInPaise: 'cheap' }, { priceInPaise: 0 }, { priceInPaise: -5 }, { priceInPaise: 25.5 }, { priceInPaise: 1_000_001 },
    { vegetarian: undefined }, { vegetarian: 'maybe' },
    { category: undefined }, { category: 'snacks' },
    { price: 40 }, // no such field
  ];
  for (const change of wrong) {
    await assert.rejects(async () => { await Dish.create({ ...good, ...change } as typeof good); }, isRefusal, JSON.stringify(change));
  }
  assert.equal(await Dish.countDocuments(), 4);

  await assert.rejects(Dish.create({ ...good, name: undefined } as unknown as typeof good), { message: /`name` is required/ }); // and says why
  await assert.rejects(Dish.create({ ...good, description: null } as unknown as typeof good), { message: /description must be text/ });

  const idli = await Dish.create({ ...good, name: ` ${'x'.repeat(80)} `, description: 'x'.repeat(300), priceInPaise: 1_000_000 });
  assert.equal(idli.name.length, 80);
  assert.equal(idli.soldOut, false);
  const emoji = await Dish.create({ ...good, name: '😀'.repeat(80), description: ' x ' }); // an emoji counts as one character
  assert.equal(emoji.description, 'x');
  const { description, ...short } = good;
  assert.equal((await Dish.create({ ...short, priceInPaise: 1 })).description, '');
});

test('categories that are not categories are refused', async (t) => {
  const { Category } = await fill(freshDatabase(t).connection);
  const good = { slug: 'hot-food-2', name: 'x'.repeat(40), position: 3 };
  for (const change of [{ slug: undefined }, { slug: 'Hot' }, { slug: 'hot food' }, { slug: '-hot' }, { slug: 'hot--food' }, { slug: 'hot-' }, { name: undefined }, { name: 'x'.repeat(41) }, { position: undefined }, { colour: 'red' }]) {
    await assert.rejects(async () => { await Category.create({ ...good, ...change } as typeof good); }, isRefusal, JSON.stringify(change));
  }
  assert.equal((await Category.create({ ...good, name: ` ${good.name} ` })).name, good.name);
  await assert.rejects(Category.create({ ...good, position: 4 }), { code: 11000 }); //  the slug is taken
  await assert.rejects(Category.create({ ...good, slug: 'cold' }), { code: 11000 }); // the position is taken
});

test('the same name twice, at the same moment: only one gets in', async (t) => {
  const { Dish, snacks } = await fill(freshDatabase(t).connection);
  const spellings = ['Vada', 'vada', 'VADA', ' vada '];
  const results = await Promise.allSettled(spellings.map((name) => Dish.create({ name, priceInPaise: 1, vegetarian: true, category: snacks._id })));
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  for (const result of results) if (result.status === 'rejected') assert.equal(result.reason.code, 11000);
});

test('the store refuses a wrong change, even if nobody has checked it before', async (t) => {
  const { connection } = freshDatabase(t);
  const { dishes } = await fill(connection);
  const store = await createMenuStore(connection);
  const id = String(dishes[0]!._id);
  for (const change of [{ priceInPaise: -5 }, { name: '' }, { description: 'x'.repeat(301) }]) {
    await assert.rejects(store.updateDish(id, change), { name: 'ValidationError' }, JSON.stringify(change));
  }
});

test('only a name that is taken counts as taken. Any other refusal by the database is an error', async (t) => {
  const { connection } = freshDatabase(t);
  const { dishes } = await fill(connection);
  const store = await createMenuStore(connection);
  await connection.db!.command({ collMod: 'dishes', validator: { never: { $exists: true } } }); // now MongoDB itself refuses everything
  await assert.rejects(store.createDish({ name: 'idli', description: '', priceInPaise: 1, vegetarian: true, soldOut: false, category: 'snacks' }), { code: 121 });
  await assert.rejects(store.updateDish(String(dishes[0]!._id), { priceInPaise: 2 }), { code: 121 });
});

test('a typing mistake in our own search is an error', async (t) => {
  const { Dish, Category } = await fill(freshDatabase(t).connection);
  await assert.rejects(async () => { await Dish.find({ vegetarain: true } as object); }, /strictQuery/);
  await assert.rejects(async () => { await Category.find({ slugg: 'x' } as object); }, /strictQuery/);
});

test('the store builds the indexes itself, and says so if it cannot', async (t) => {
  const { connection } = freshDatabase(t);
  await connection.createCollection('dishes'); // somebody has made it by hand, without our settings
  await createMenuStore(connection);
  const indexes = await connection.collection('dishes').indexes();
  const byName = indexes.find((index) => index.name === 'name_1');
  assert.equal(byName?.unique, true);
  assert.equal(byName?.collation?.strength, 2);

  for (const [collection, twice] of [['dishes', { name: 'tea' }], ['categories', { slug: 'drinks' }]] as const) {
    const spoiled = freshDatabase(t).connection;
    await spoiled.collection(collection).insertMany([{ ...twice }, { ...twice }]);
    await assert.rejects(createMenuStore(spoiled), /duplicate key/, collection);
  }
});

test('two seeds at the same moment: one menu, and one error', { skip: onAtlas && 'needs a direct line to MongoDB' }, async (t) => {
  const { connection, url } = freshDatabase(t);
  const line = await cable(t, url);
  const seeds = await Promise.all([connect(line.url), connect(line.url)]); // two programs, each with its own connection
  t.after(() => Promise.all(seeds.map((seed) => seed.close())));
  line.set('slow'); // or else one is nearly always finished before the other looks
  const results = await Promise.allSettled(seeds.map(seedMenu));
  assert.deepEqual(results.map((result) => result.status).sort(), ['fulfilled', 'rejected']);
  const { Dish, Category } = menuModels(connection);
  assert.deepEqual([await Dish.countDocuments(), await Category.countDocuments()], [10, 4]);
});

test('seed leaves a database alone that has only dishes, or only categories', async (t) => {
  for (const collection of ['dishes', 'categories']) {
    const { connection } = freshDatabase(t);
    await connection.collection(collection).insertOne({ name: 'tea', slug: 'x', position: 9 });
    await assert.rejects(seedMenu(connection), /not empty/);
    const { Dish, Category } = menuModels(connection);
    assert.equal(await Dish.countDocuments() + await Category.countDocuments(), 1);
  }
});
