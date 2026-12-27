// The addresses of the menu.
import express, { type RequestHandler, type Response, type Router } from 'express';
import { jsonBody } from '../body.ts';
import { checkBody, wrongFields } from '../checks.ts';
import { allowOnly, HttpError } from '../errors.ts';
import { checkDishFilter } from './filter.ts';
import { dishChange, newDish, type Category, type Dish } from './schemas.ts';
import type { MenuStore, Saved } from './store.ts';

const NO_CATEGORY = 'There is no such category. GET /categories lists them all';
const WRONG = 'invalid_dish';
const noDish = () => new HttpError(404, 'not_found', 'There is no dish with this id');

export function menuRoutes(store: MenuStore, managerOnly: RequestHandler): Router {
  const router = express.Router({ caseSensitive: true, strict: true }); // a router doesn't inherit these from the app

  router.route('/dishes')
    .get(async (req, res: Response<Dish[]>) => {
      const dishes = await store.listDishes(checkDishFilter(req.query));
      if (!dishes) throw new HttpError(400, 'invalid_filter', NO_CATEGORY);
      res.json(dishes);
    })
    .post(managerOnly, jsonBody, async (req, res: Response<Dish>) => {
      const dish = dishOrError(await store.createDish(checkBody(newDish, req.body, WRONG)));
      res.status(201).location(`/dishes/${dish.id}`).json(dish);
    })
    .all(allowOnly('GET, HEAD, POST'));

  router.route('/dishes/:id')
    .get(async (req, res: Response<Dish>) => {
      const dish = await store.getDish(req.params.id);
      if (!dish) throw noDish();
      res.json(dish);
    })
    .patch(managerOnly, jsonBody, async (req, res: Response<Dish>) => {
      res.json(dishOrError(await store.updateDish(String(req.params.id), checkBody(dishChange, req.body, WRONG))));
    })
    .delete(managerOnly, async (req, res) => {
      if (!await store.deleteDish(String(req.params.id))) throw noDish();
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
