// Checks what a visitor sends. Returns it clean, or throws an HttpError that says what's wrong.
import type { z } from 'zod';
import { HttpError } from '../errors.ts';
import { dishFilter } from './schemas.ts';

export const wrongFields = (fields: Record<string, string>) => {
  const count = Object.keys(fields).length;
  return new HttpError(400, 'invalid_dish', count === 1 ? '1 field is wrong' : `${count} fields are wrong`, { fields });
};

export function checkBody<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (result.success) return result.data;

  const problems = new Map<string, string>(); // one per field: the first is the most helpful
  let whole = ''; // what's wrong with the body as a whole
  for (const issue of result.error.issues) {
    const [field] = issue.path;
    if (issue.code === 'unrecognized_keys') for (const key of issue.keys) problems.set(key, 'is not a field that can be sent');
    else if (field === undefined) whole = issue.code === 'invalid_type' ? 'The body must be an object' : issue.message;
    else if (!problems.has(String(field))) problems.set(String(field), issue.message);
  }
  if (problems.size > 0) throw wrongFields(Object.fromEntries(problems));
  throw new HttpError(400, 'invalid_dish', whole);
}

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
