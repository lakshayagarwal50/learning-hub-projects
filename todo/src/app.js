// Puts everything together: one function that answers one request.
import { isUnavailable } from './database.js';
import { HttpError, readJson, sendError, sendJson } from './http.js';
import { createRouter } from './router.js';
import { checkChanges, checkFilter, checkNewTask } from './validate.js';

export function createApp({ store, logError = console.error }) {
  const router = createRouter();

  router.add('GET', '/health', ({ res }) => sendJson(res, 200, { status: 'ok' }));

  router.add('GET', '/tasks', async ({ res, url }) => {
    sendJson(res, 200, await store.list(checkFilter(url.searchParams)));
  });

  router.add('POST', '/tasks', async ({ req, res }) => {
    const task = await store.create(checkNewTask(await readJson(req)));
    sendJson(res, 201, task, { Location: `/tasks/${task.id}` });
  });

  router.add('GET', '/tasks/:id', async ({ res, params }) => {
    sendJson(res, 200, (await store.get(toId(params.id))) ?? noSuchTask());
  });

  router.add('PATCH', '/tasks/:id', async ({ req, res, params }) => {
    const changes = checkChanges(await readJson(req)); // first the body, then the task
    sendJson(res, 200, (await store.update(toId(params.id), changes)) ?? noSuchTask());
  });

  router.add('DELETE', '/tasks/:id', async ({ res, params }) => {
    if (!(await store.remove(toId(params.id)))) noSuchTask();
    res.writeHead(204).end();
  });

  return async function handle(req, res) {
    try {
      const url = readUrl(req.url);
      const { handler, params } = router.find(req.method, url.pathname);
      await handler({ req, res, url, params });
    } catch (err) {
      if (err instanceof HttpError) return sendError(res, err);
      // The visitor hung up while sending: not our bug. (destroyed alone isn't enough: it's also
      // true after a body has been read normally. complete says whether everything arrived.)
      if (req.destroyed && !req.complete) return;
      logError(err);
      if (res.headersSent) return res.destroy(); // too late for a proper answer
      if (isUnavailable(err)) {
        return sendError(res, { status: 503, code: 'database_unavailable', message: 'The database is not answering, please try again' });
      }
      sendError(res, { status: 500, code: 'internal_error', message: 'Something went wrong on our side' });
    }
  };
}

function readUrl(target) {
  // Usually '/tasks?done=true'. HTTP also allows a complete address here.
  const url = URL.parse(target.startsWith('/') ? `http://localhost${target}` : target);
  if (url) {
    try {
      decodeURIComponent(url.pathname); // only a check: throws for a broken %-sign such as %E0%A4%A
      return url;
    } catch { /* falls through to the error below */ }
  }
  throw new HttpError(400, 'invalid_url', 'The address cannot be read');
}

// '7' → 7. Anything that can't be an id ('abc', '1.5', '007') gives undefined: no task has that.
const toId = (text) => (/^[1-9]\d*$/.test(text) ? Number(text) : undefined);

function noSuchTask() {
  throw new HttpError(404, 'not_found', 'There is no task with this id');
}
