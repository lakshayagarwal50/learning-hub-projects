// The addresses for orders, and for customers who can't order any more.
import express, { type Response, type Router } from 'express';
import { notAllowed, type Guards, type LoggedIn } from '../accounts/guards.ts';
import { jsonBody } from '../body.ts';
import { checkBody, wrongFields } from '../checks.ts';
import { allowOnly, HttpError } from '../errors.ts';
import type { NotChanged, NotPlaced, Orders } from './orders.ts';
import { idempotencyKey, newOrder, orderFilter, statusChange, type BlockedCustomer, type Order, type OrderPage } from './schemas.ts';

const WRONG = 'invalid_order';
const noOrder = () => new HttpError(404, 'not_found', 'There is no order with this id');

export function orderRoutes(orders: Orders, { mustBeLoggedIn, mustBeAllowedTo, logged }: Guards): Router {
  const router = express.Router({ caseSensitive: true, strict: true });
  const managersOnly = mustBeAllowedTo('unblock customers');

  router.use(['/orders', '/blocked-customers'], (req, res, next) => {
    res.set('Cache-Control', 'no-store'); // names and phone numbers
    next();
  });

  router.route('/orders')
    .get(mustBeLoggedIn, async (req, res: Response<OrderPage, LoggedIn>) => {
      const page = await orders.list(res.locals.user, checkBody(orderFilter, req.query, 'invalid_filter'));
      if (!page) throw wrongFields('invalid_filter', { cursor: 'must be the nextCursor of the page before' });
      res.json(page);
    })
    .post(mustBeLoggedIn, jsonBody, mustBeLoggedIn, async (req, res: Response<Order, LoggedIn>) => {
      const { data: key } = idempotencyKey.safeParse(req.get('Idempotency-Key'));
      if (!key) throw new HttpError(400, 'invalid_key', 'Send an Idempotency-Key: a new random text for each order, with 1 to 100 characters, and no spaces');
      const { order, isNew } = placedOrRefuse(await orders.place(res.locals.user, key, checkBody(newOrder, req.body, WRONG)));
      if (isNew) logged(res, `POST /orders/${order.id}`);
      res.status(201).location(`/orders/${order.id}`).json(order); // the same for a retry: the phone needn't know that it was one
    })
    .all(allowOnly('GET, HEAD, POST'));

  router.route('/orders/:id')
    .get(mustBeLoggedIn, async (req, res: Response<Order, LoggedIn>) => {
      const order = await orders.get(res.locals.user, String(req.params.id));
      if (!order) throw noOrder();
      res.json(order);
    })
    .patch(mustBeLoggedIn, jsonBody, mustBeLoggedIn, async (req, res: Response<Order, LoggedIn>) => {
      const { status } = checkBody(statusChange, req.body, WRONG);
      const { order, changed } = changedOrRefuse(await orders.change(res.locals.user, String(req.params.id), status));
      if (changed) logged(res, `PATCH /orders/${order.id} ${status}`);
      res.json(order);
    })
    .all(allowOnly('GET, HEAD, PATCH'));

  router.route('/blocked-customers')
    .get(managersOnly, async (req, res: Response<BlockedCustomer[]>) => { res.json(await orders.blocked()); })
    .all(allowOnly('GET, HEAD'));

  router.route('/blocked-customers/:id')
    .delete(managersOnly, async (req, res: Response<unknown, LoggedIn>) => {
      const id = String(req.params.id).toLowerCase();
      if (!await orders.unblock(id)) throw new HttpError(404, 'not_found', 'There is no blocked customer with this id');
      logged(res, `DELETE /blocked-customers/${id}`);
      res.status(204).end();
    })
    .all(allowOnly('DELETE'));

  return router;
}

function placedOrRefuse<T extends object>(result: T | NotPlaced): T {
  if (!('problem' in result)) return result;
  switch (result.problem) {
    case 'key_reused': throw new HttpError(422, 'key_reused', 'This Idempotency-Key belongs to a different order');
    case 'kitchen_closed': throw new HttpError(409, 'kitchen_closed', 'The café is closed. GET /opening-hours says when it opens');
    case 'ordering_blocked': throw new HttpError(403, 'ordering_blocked', 'Two of your orders were not collected. Please talk to us before you order again');
    case 'open_order': throw new HttpError(409, 'open_order', 'You have an open order already');
    case 'dish_unavailable': throw new HttpError(409, 'dish_unavailable', 'Not everything can be ordered', { fields: result.dishes });
    case 'price_changed': throw new HttpError(409, 'price_changed', `The menu has changed. The total is ${result.totalInPaise} paise now`);
  }
}

function changedOrRefuse<T extends object>(result: T | NotChanged): T {
  if (!('problem' in result)) return result;
  switch (result.problem) {
    case 'not_allowed': throw notAllowed();
    case 'not_found': throw noOrder();
    case 'too_early': throw new HttpError(409, 'too_early', 'Give them 30 minutes after the food was ready');
    case 'wrong_status': throw new HttpError(409, 'wrong_status', `That doesn't fit any more: the order is ${result.status}`);
  }
}
