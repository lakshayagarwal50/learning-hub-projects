// The addresses of the photos.
import express, { type Response, type Router } from 'express';
import type { Guards, LoggedIn } from '../accounts/guards.ts';
import { wrongFields } from '../checks.ts';
import { allowOnly, HttpError } from '../errors.ts';
import type { Dish } from '../menu/schemas.ts';
import type { Photos } from './photos.ts';
import { photoBody } from './upload.ts';

const noPhoto = () => new HttpError(404, 'not_found', 'There is no such photo');

export function photoRoutes(photos: Photos, { mustBeAllowedTo, logged }: Guards): Router {
  const router = express.Router({ caseSensitive: true, strict: true });
  const managersOnly = mustBeAllowedTo('change the menu');

  router.route('/dishes/:id/photo')
    .put(managersOnly, photoBody, managersOnly, async (req, res: Response<Dish, LoggedIn>) => {
      const result = await photos.put(String(req.params.id), req.file!.buffer);
      if ('problem' in result) {
        if (result.problem === 'not_found') throw new HttpError(404, 'not_found', 'There is no dish with this id');
        throw wrongFields('invalid_photo', { photo: 'must be a photo: JPEG, PNG or WebP, with at most 64 megapixels, and 200 MB when unpacked' });
      }
      logged(res, `PUT /dishes/${result.dish.id}/photo`);
      res.json(result.dish);
    })
    .delete(managersOnly, async (req, res: Response<unknown, LoggedIn>) => {
      const id = String(req.params.id).toLowerCase();
      if (!await photos.remove(id)) throw noPhoto();
      logged(res, `DELETE /dishes/${id}/photo`);
      res.status(204).end();
    })
    .all(allowOnly('PUT, DELETE'));

  router.route('/photos/:name')
    .get(async (req, res) => {
      const photo = await photos.read(req.params.name);
      if (!photo) throw noPhoto();
      // Only now, when nothing can go wrong any more: an error mustn't be kept for a year.
      // A new photo gets a new name, so what's behind this one never changes. Nobody has to ask twice.
      res.set({ 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
      res.type('webp').send(photo);
    })
    .all(allowOnly('GET, HEAD'));

  return router;
}
