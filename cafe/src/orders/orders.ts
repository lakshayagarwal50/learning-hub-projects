// Ordering, and the life of an order. Knows the database, but nothing about HTTP.
import { isValidObjectId, type Connection } from 'mongoose';
import { may } from '../accounts/roles.ts';
import type { User } from '../accounts/schemas.ts';
import { isTaken } from '../database.ts';
import type { Hours } from '../hours/hours.ts';
import { menuModels } from '../menu/models.ts';
import { createQueues } from '../queue.ts';
import { readCursor, writeCursor } from './cursor.ts';
import { orderModel, type OrderDoc } from './models.ts';
import type { BlockedCustomer, NewOrder, Order, OrderFilter, OrderPage } from './schemas.ts';
import { EXPIRES_AFTER, MISSED_LIMIT, NEXT, NOT_COLLECTED_AFTER, type NewStatus, type Status } from './status.ts';

export type NotPlaced =
  | { problem: 'key_reused' | 'kitchen_closed' | 'ordering_blocked' | 'open_order' }
  | { problem: 'dish_unavailable'; dishes: Record<string, string> } // what's wrong with each one, by its id
  | { problem: 'price_changed'; totalInPaise: number };
export type NotChanged = { problem: 'not_allowed' | 'not_found' | 'too_early' } | { problem: 'wrong_status'; status: Status };

export type Orders = {
  place(user: User, key: string, input: NewOrder): Promise<{ order: Order; isNew: boolean } | NotPlaced>;
  list(user: User, filter: OrderFilter): Promise<OrderPage | undefined>; // undefined: the cursor is broken
  get(user: User, id: string): Promise<Order | undefined>;
  change(user: User, id: string, status: NewStatus): Promise<{ order: Order; changed: boolean } | NotChanged>;
  blocked(): Promise<BlockedCustomer[]>;
  unblock(id: string): Promise<boolean>; // false: this customer isn't blocked
};

type Saved = OrderDoc & { _id: unknown };

export async function createOrders({ connection, hours, now }: { connection: Connection; hours: Hours; now: () => Date }): Promise<Orders> {
  const Order = orderModel(connection);
  const { Dish } = menuModels(connection);
  await Order.init();
  const inTurn = createQueues(); // one customer's orders, one after the other

  const isStaff = (user: User) => may(user.role, 'handle orders');
  // Whose orders may somebody see? This goes into every question to the database, so it can't be forgotten.
  const visibleTo = (user: User) => (isStaff(user) ? {} : { customer: user.id });
  const show = (user: User, saved: Saved) => toOrder(saved, isStaff(user));

  // Nobody has to wake up every minute to look for old orders. It's enough to do it before anybody looks at them.
  async function expireOld(time: Date) {
    const latest = new Date(time.getTime() - EXPIRES_AFTER);
    await Order.updateMany({ status: 'placed', placedAt: { $lte: latest } }, { $set: { status: 'expired' } });
  }

  // Counted, instead of kept in a field of its own: a number that's kept twice is wrong one day.
  const missed = { status: 'not_collected', forgiven: false } as const;
  const isBlocked = async (id: string) => await Order.countDocuments({ customer: id, ...missed }) >= MISSED_LIMIT;

  // Name and price as they are now. They're copied into the order, and stay there.
  async function lookUp(wanted: NewOrder['items']) {
    const found = await Dish.find({ _id: { $in: wanted.map(({ dish }) => dish).filter((id) => isValidObjectId(id)) } }).lean();
    const menu = new Map(found.map((dish) => [String(dish._id), dish]));
    const unavailable = new Map<string, string>(); // and not {}: a customer may send __proto__
    const items = wanted.flatMap(({ dish: id, quantity }) => {
      const dish = menu.get(id);
      if (dish && !dish.soldOut) return [{ dish: dish._id, name: dish.name, priceInPaise: dish.priceInPaise, quantity }];
      unavailable.set(id, dish ? 'is sold out' : 'is not on the menu');
      return [];
    });
    return { items, unavailable, totalInPaise: items.reduce((sum, { priceInPaise, quantity }) => sum + priceInPaise * quantity, 0) };
  }

  // This customer has used the key before. Is it the same order once more, or something else?
  async function findRetry(user: User, key: string, input: NewOrder) {
    const saved = await Order.findOne({ customer: user.id, key }).lean();
    if (!saved) return undefined;
    return isSame(saved, input) ? { order: show(user, saved), isNew: false } : { problem: 'key_reused' as const };
  }

  async function place(user: User, key: string, input: NewOrder): Promise<{ order: Order; isNew: boolean } | NotPlaced> {
    const time = now();
    await expireOld(time);
    // First of all: a retry gets its order, even if the café has closed in the meantime.
    const retry = await findRetry(user, key, input);
    if (retry) return retry;

    if (!(await hours.get()).openNow) return { problem: 'kitchen_closed' };
    if (await isBlocked(user.id)) return { problem: 'ordering_blocked' };
    const { items, unavailable, totalInPaise } = await lookUp(input.items);
    if (unavailable.size > 0) return { problem: 'dish_unavailable', dishes: Object.fromEntries(unavailable) };
    if (totalInPaise !== input.totalInPaise) return { problem: 'price_changed', totalInPaise };

    const { phone, note } = input;
    try {
      const saved = await Order.create({ customer: user.id, customerName: user.name, phone, note, key, status: 'placed', items, totalInPaise, placedAt: time });
      // Did the last one become "not collected" while we were busy here? Then this one is taken back, unless the kitchen has accepted it already.
      if (await isBlocked(user.id) && (await Order.deleteOne({ _id: saved._id, status: 'placed' })).deletedCount === 1) return { problem: 'ordering_blocked' };
      return { order: show(user, saved.toObject()), isNew: true };
    } catch (err) {
      if (!isTaken(err)) throw err;
      // One of the two unique indexes. Either the same order was faster by a moment, or there's another one that's still open.
      return await findRetry(user, key, input) ?? { problem: 'open_order' };
    }
  }

  async function change(user: User, id: string, status: NewStatus): Promise<{ order: Order; changed: boolean } | NotChanged> {
    const time = now();
    const { staff, customer }: { staff: readonly Status[]; customer: readonly Status[] } = NEXT[status];
    const from = isStaff(user) ? staff : customer;
    if (from.length === 0) return { problem: 'not_allowed' };
    if (!isValidObjectId(id)) return { problem: 'not_found' };
    await expireOld(time);

    // Looking and changing are one step. If the kitchen accepts and the customer cancels at the same moment, only one of them finds its order.
    const readyLongAgo = { readyAt: { $lte: new Date(time.getTime() - NOT_COLLECTED_AFTER) } };
    const mine = { _id: id, ...visibleTo(user) };
    const saved = await Order.findOneAndUpdate(
      { ...mine, status: { $in: from }, ...(status === 'not_collected' && readyLongAgo) },
      { $set: { status, ...(status === 'ready' && { readyAt: time }) } },
      { returnDocument: 'after', runValidators: true },
    ).lean();
    if (saved) return { order: show(user, saved), changed: true };

    // Nothing has changed. Only now do we look why.
    const current = await Order.findOne(mine).lean();
    if (!current) return { problem: 'not_found' };
    if (current.status === status) return { order: show(user, current), changed: false };
    if (!from.includes(current.status)) return { problem: 'wrong_status', status: current.status };
    // It would be possible now. Either the food hasn't been waiting for long enough, or the order has just moved on, between our two looks.
    return status === 'not_collected' ? { problem: 'too_early' } : change(user, id, status);
  }

  return {
    // In a queue: if the same order arrives twice, the second one waits until it can find the first one.
    place: (user, key, input) => inTurn(user.id, () => place(user, key, input)),

    async list(user, { status, limit, cursor }) {
      const last = cursor === undefined ? undefined : readCursor(cursor);
      if (last === null) return undefined;
      await expireOld(now());
      const found = await Order.find({
        ...visibleTo(user),
        ...(status && { status }),
        ...(last && { $or: [{ placedAt: { $lt: last.placedAt } }, { placedAt: last.placedAt, _id: { $lt: last.id } }] }),
      }).sort({ placedAt: -1, _id: -1 }).limit(limit + 1).lean(); // one more than asked for: is there another page?
      const page = found.slice(0, limit);
      const end = page.at(-1);
      return { orders: page.map((saved) => show(user, saved)), nextCursor: end && found.length > limit ? writeCursor(end) : null };
    },

    async get(user, id) {
      if (!isValidObjectId(id)) return undefined;
      await expireOld(now());
      const saved = await Order.findOne({ _id: id, ...visibleTo(user) }).lean();
      return saved ? show(user, saved) : undefined;
    },

    change,

    async blocked() {
      const found = await Order.aggregate<{ _id: unknown; name: string; notCollected: number }>([
        { $match: missed },
        { $sort: { placedAt: 1 } },
        { $group: { _id: '$customer', name: { $last: '$customerName' }, notCollected: { $sum: 1 } } },
        { $match: { notCollected: { $gte: MISSED_LIMIT } } },
        { $sort: { name: 1, _id: 1 } },
      ]);
      return found.map(({ _id, name, notCollected }) => ({ id: String(_id), name, notCollected }));
    },

    async unblock(id) {
      if (!isValidObjectId(id) || !await isBlocked(id)) return false;
      const { modifiedCount } = await Order.updateMany({ customer: id, ...missed }, { $set: { forgiven: true } });
      return modifiedCount > 0; // 0: another manager was faster
    },
  };
}

function isSame(saved: Saved, { items, totalInPaise, phone, note }: NewOrder) {
  const list = (all: { dish: unknown; quantity: number }[]) => all.map(({ dish, quantity }) => `${dish} ${quantity}`).sort().join();
  return list(saved.items) === list(items) && saved.totalInPaise === totalInPaise && saved.phone === phone && saved.note === note;
}

// Field by field, as always. The phone number is only for those who may have to call.
function toOrder({ _id, status, items, totalInPaise, note, placedAt, readyAt, customerName, phone }: Saved, forStaff: boolean): Order {
  return {
    id: String(_id),
    status,
    items: items.map(({ dish, name, priceInPaise, quantity }) => ({ dish: String(dish), name, priceInPaise, quantity })),
    totalInPaise,
    note,
    placedAt: placedAt.toISOString(),
    readyAt: readyAt?.toISOString() ?? null,
    ...(forStaff && { customer: { name: customerName, phone } }),
  };
}
