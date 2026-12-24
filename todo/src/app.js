// Puts everything together: which address leads to which function.
import express from 'express';
import { jsonBody } from './body.js';
import { errorHandler, HttpError, notFound } from './errors.js';
import { checkChanges, checkFilter, checkNewTask } from './validate.js';

export function createApp({ store, logError = console.error }) {
  const app = express();
  app.disable('x-powered-by');
  app.enable('case sensitive routing'); // /TASKS is not /tasks
  app.enable('strict routing'); //         and neither is /tasks/

  app.route('/health')
    .get((req, res) => res.json({ status: 'ok' }))
    .all(allowOnly('GET, HEAD'));

  app.route('/tasks')
    .get(async (req, res) => {
      res.json(await store.list(checkFilter(req.query)));
    })
    .post(jsonBody, async (req, res) => {
      const task = await store.create(checkNewTask(req.body));
      res.status(201).location(`/tasks/${task.id}`).json(task);
    })
    .all(allowOnly('GET, HEAD, POST'));

  app.route('/tasks/:id')
    .get(async (req, res) => {
      res.json((await store.get(toId(req.params.id))) ?? noSuchTask());
    })
    .patch(jsonBody, async (req, res) => {
      const changes = checkChanges(req.body); // first the body, then the task
      res.json((await store.update(toId(req.params.id), changes)) ?? noSuchTask());
    })
    .delete(async (req, res) => {
      if (!(await store.remove(toId(req.params.id)))) noSuchTask();
      res.status(204).end();
    })
    .all(allowOnly('GET, HEAD, PATCH, DELETE'));

  app.use(notFound);
  app.use(errorHandler(logError)); // last, so that it catches everything from above
  return app;
}

// The address exists, but not with this method. Express alone would say 404.
function allowOnly(methods) {
  return () => {
    throw new HttpError(405, 'method_not_allowed', `Allowed here: ${methods}`, { Allow: methods });
  };
}

// '7' → 7. Anything that can't be an id ('abc', '1.5', '007') gives undefined: no task has that.
const toId = (text) => (/^[1-9]\d*$/.test(text) ? Number(text) : undefined);

function noSuchTask() {
  throw new HttpError(404, 'not_found', 'There is no task with this id');
}
