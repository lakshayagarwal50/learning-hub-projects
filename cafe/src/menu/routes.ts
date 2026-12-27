// The addresses of the menu.
import express, { type Response, type Router } from 'express';
import { notAllowed, type Guards, type LoggedIn } from '../accounts/guards.ts';
import { may } from '../accounts/roles.ts';
import { jsonBody } from '../body.ts';
import { checkBody, wrongFields } from '../checks.ts';
import { allowOnly, HttpError } from '../errors.ts';
import type { Photos } from '../photos/photos.ts';
import { checkDishFilter } from './filter.ts';
import { dishChange, newDish, type Category, type Dish } from './schemas.ts';
import type { MenuStore, Saved } from './store.ts';

const NO_CATEGORY = 'There is no such category. GET /categories lists them all';
const WRONG = 'invalid_dish';
const noDish = () => new HttpError(404, 'not_found', 'There is no dish with this id');

export function menuRoutes(store: MenuStore, photos: Photos, { mustBeAllowedTo, logged }: Guards): Router {
  const router = express.Router({ caseSensitive: true, strict: true }); // a router doesn't inherit these from the app
  const managersOnly = mustBeAllowedTo('change the menu');
  const staffOnly = mustBeAllowedTo('mark sold out');

  router.route('/dishes')
    .get(async (req, res: Response<Dish[]>) => {
      const dishes = await store.listDishes(checkDishFilter(req.query));
      if (!dishes) throw new HttpError(400, 'invalid_filter', NO_CATEGORY);
      res.json(dishes);
    })
    .post(managersOnly, jsonBody, managersOnly, async (req, res: Response<Dish, LoggedIn>) => {
      const dish = dishOrError(await store.createDish(checkBody(newDish, req.body, WRONG)));
      logged(res, `POST /dishes/${dish.id}`);
      res.status(201).location(`/dishes/${dish.id}`).json(dish);
    })
    .all(allowOnly('GET, HEAD, POST'));

  router.route('/dishes/:id')
    .get(async (req, res: Response<Dish>) => {
      const dish = await store.getDish(req.params.id);
      if (!dish) throw noDish();
      res.json(dish);
    })
    .patch(staffOnly, jsonBody, staffOnly, async (req, res: Response<Dish, LoggedIn>) => {
      const change = checkBody(dishChange, req.body, WRONG);
      // The cook may say that something has run out. All the other fields are for managers.
      const forbidden = Object.keys(change).filter((field) => field !== 'soldOut');
      if (forbidden.length > 0 && !may(res.locals.user.role, 'change the menu')) {
        throw notAllowed(Object.fromEntries(forbidden.map((field) => [field, 'can only be changed by a manager'])));
      }
      const dish = dishOrError(await store.updateDish(String(req.params.id), change));
      logged(res, `PATCH /dishes/${dish.id}`);
      res.json(dish);
    })
    .delete(managersOnly, async (req, res: Response<unknown, LoggedIn>) => {
      const id = String(req.params.id).toLowerCase(); // both ways of writing it lead to the dish, and one of them to the log
      const deleted = await store.deleteDish(id);
      if (!deleted) throw noDish();
      logged(res, `DELETE /dishes/${id}`);
      await photos.forget(deleted.photo);
      res.status(204).end();
    })
    .all(allowOnly('GET, HEAD, PATCH, DELETE'));

  router.route('/categories')
    .get(async (req, res: Response<Category[]>) => {
      res.json(await store.listCategories());
    })
    .all(allowOnly('GET, HEAD'));

  return router;
}

// The store says what went wrong. Here, that becomes a status.
function dishOrError(saved: Saved): Dish {
  if ('dish' in saved) return saved.dish;
  switch (saved.problem) {
    case 'unknown_category': throw wrongFields(WRONG, { category: NO_CATEGORY });
    case 'name_taken': throw new HttpError(409, 'name_taken', 'There is a dish with this name already');
    case 'not_found': throw noDish();
  }
}
