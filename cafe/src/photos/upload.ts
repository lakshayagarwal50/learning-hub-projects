// Reads a form with one file in it. Multer does the reading, and we decide how much of it there may be.
import type { RequestHandler } from 'express';
import multer from 'multer';
import { wrongFields } from '../checks.ts';
import { HttpError } from '../errors.ts';

const MAX_PHOTO = 10 * 1024 * 1024; // 10 MB: photos from a phone usually have 2 to 6
const AROUND_IT = 4 * 1024; // the form's own lines, with room to spare
const missing = () => wrongFields('invalid_photo', { photo: 'is missing' });
const tooLarge = () => new HttpError(413, 'body_too_large', 'The photo must not be larger than 10 MB');

// Into memory, and not into a folder: nothing is saved before we know what it is. One photo, and nothing else.
const read = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PHOTO, parts: 1 } }).single('photo');

export const photoBody: RequestHandler = (req, res, next) => {
  const type = req.is('multipart/form-data'); // null: there's no body at all
  if (type === null || req.get('Content-Length') === '0') throw missing();
  if (!type) throw new HttpError(415, 'unsupported_media_type', 'Send the photo in a form, as multipart/form-data');
  if (Number(req.get('Content-Length')) > MAX_PHOTO + AROUND_IT) throw tooLarge(); // said so itself: no need to wait for it

  read(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') return next(tooLarge());
    if (err) return next(new HttpError(400, 'invalid_photo', 'Send a form with exactly one file, in the field photo'));
    next(req.file ? undefined : missing());
  });
};
