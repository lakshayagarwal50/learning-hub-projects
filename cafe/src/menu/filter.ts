// Checks the filters in the address of GET /dishes.
import { HttpError } from '../errors.ts';
import { dishFilter } from './schemas.ts';

const ALLOWED = Object.keys(dishFilter.shape).join(', ');
const wrongFilter = (message: string) => new HttpError(400, 'invalid_filter', message);

export function checkDishFilter(query: Record<string, unknown>) {
  for (const [name, value] of Object.entries(query)) {
    if (!Object.hasOwn(dishFilter.shape, name)) throw wrongFilter(`Unknown filter "${name}". Allowed: ${ALLOWED}`);
    if (typeof value !== 'string') throw wrongFilter(`"${name}" may only be there once`); // twice gives a list
  }
  const result = dishFilter.safeParse(query);
  if (result.success) return result.data;
  const [issue] = result.error.issues;
  throw wrongFilter(`"${String(issue!.path[0])}" ${issue!.message}`);
}
