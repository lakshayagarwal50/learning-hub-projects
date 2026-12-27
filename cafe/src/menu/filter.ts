// Checks what's after the question mark. Returns a clean filter, or throws an HttpError.
import { HttpError } from '../errors.ts';
import type { DishFilter } from './store.ts';

const ALLOWED = ['vegetarian', 'soldOut', 'category', 'search'];
const MAX_SEARCH = 50;
const wrong = (message: string) => new HttpError(400, 'invalid_filter', message);

export function checkDishFilter(query: Record<string, unknown>): DishFilter {
  const filter: DishFilter = {};
  for (const [name, value] of Object.entries(query)) {
    if (!ALLOWED.includes(name)) throw wrong(`Unknown filter "${name}". Allowed: ${ALLOWED.join(', ')}`);
    if (typeof value !== 'string') throw wrong(`"${name}" may only be there once`); // twice gives a list
    if (name === 'vegetarian' || name === 'soldOut') filter[name] = toBoolean(name, value);
    if (name === 'category') filter.category = value;
    if (name === 'search') filter.search = toSearch(value);
  }
  return filter;
}

function toBoolean(name: string, value: string): boolean {
  if (value !== 'true' && value !== 'false') throw wrong(`"${name}" must be true or false`);
  return value === 'true';
}

function toSearch(value: string): string {
  const text = value.normalize('NFC').trim(); // the same spelling as in the database
  if (text === '') throw wrong('"search" must not be empty');
  if ([...text].length > MAX_SEARCH) throw wrong(`"search" must have at most ${MAX_SEARCH} characters`);
  if (/\p{Cc}/u.test(text)) throw wrong('"search" must not contain control characters'); // MongoDB can't search for \0
  return text;
}
