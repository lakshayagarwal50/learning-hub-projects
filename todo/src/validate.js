// Checks what visitors send. Returns clean data, or throws an HttpError.
import { HttpError } from './errors.js';

const MAX_TITLE = 200;
const wrong = (message) => new HttpError(400, 'invalid_task', message);

function checkObject(body, allowed) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw wrong('The body must be a JSON object');
  }
  for (const field of Object.keys(body)) {
    if (!allowed.includes(field)) throw wrong(`Unknown field "${field}". Allowed: ${allowed.join(', ')}`);
  }
}

function checkTitle(title) {
  if (typeof title !== 'string') throw wrong('"title" must be text');
  const clean = title.toWellFormed().trim(); // half an emoji becomes �, as it would in the database
  if (clean === '') throw wrong('"title" must not be empty');
  if ([...clean].length > MAX_TITLE) throw wrong(`"title" must have at most ${MAX_TITLE} characters`);
  return clean;
}

export function checkNewTask(body) {
  checkObject(body, ['title']);
  return { title: checkTitle(body.title) };
}

export function checkChanges(body) {
  checkObject(body, ['title', 'done']);
  const changes = {};
  if (Object.hasOwn(body, 'title')) changes.title = checkTitle(body.title);
  if (Object.hasOwn(body, 'done')) {
    if (typeof body.done !== 'boolean') throw wrong('"done" must be true or false');
    changes.done = body.done;
  }
  if (Object.keys(changes).length === 0) throw wrong('Send "title", "done" or both');
  return changes;
}

export function checkFilter({ done }) {
  if (done === undefined) return {};
  if (done !== 'true' && done !== 'false') { // twice (?done=true&done=true) gives a list, which is wrong, too
    throw new HttpError(400, 'invalid_filter', '"done" must be true or false');
  }
  return { done: done === 'true' };
}
