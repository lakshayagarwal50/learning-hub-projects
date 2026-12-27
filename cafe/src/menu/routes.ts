// The addresses of the menu.
import express, { type Response, type Router } from 'express';
import { allowOnly, HttpError } from '../errors.ts';
import { checkDishFilter } from './filter.ts';
import type { Category, Dish, MenuStore } from './store.ts';

export function menuRoutes(store: MenuStore): Router {
  const router = express.Router({ caseSensitive: true, strict: true }); // a router doesn't inherit these from the app

  router.route('/dishes')
    .get(async (req, res: Response<Dish[]>) => {
      const dishes = await store.listDishes(checkDishFilter(req.query));
      if (!dishes) throw new HttpError(400, 'invalid_filter', 'There is no such category. GET /categories lists them all');
      res.json(dishes);
    })
    .all(allowOnly('GET, HEAD'));

  router.route('/dishes/:id')
    .get(async (req, res: Response<Dish>) => {
      const dish = await store.getDish(req.params.id);
      if (!dish) throw new HttpError(404, 'not_found', 'There is no dish with this id');
      res.json(dish);
    })
    .all(allowOnly('GET, HEAD'));

  router.route('/categories')
    .get(async (req, res: Response<Category[]>) => {
      res.json(await store.listCategories());
    })
    .all(allowOnly('GET, HEAD'));

  return router;
}
