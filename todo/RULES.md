# To-do 1: the rules

What the app must do, written before the code. The tests in `test/` check them. Not tested
automatically: the forced end after 10 seconds, and the default port and host.

## A task

| Field | Type | Rules |
|---|---|---|
| `id` | number | 1, 2, 3, … Given by the server. Never used twice, even after a task is deleted |
| `title` | text | 1 to 200 characters (an emoji such as 😀 counts as one), after spaces at both ends are removed |
| `done` | true / false | `false` when the task is created |
| `createdAt` | text | When it was created, as an ISO date in UTC |

Tasks live in memory. When the program stops, they're gone. (To-do 2 changes that.)

## The requests

| Request | Does | Success |
|---|---|---|
| `GET /tasks` | all tasks, oldest first | 200 |
| `GET /tasks?done=true` or `false` | only the finished, or only the open ones | 200 |
| `POST /tasks` with `{ "title": "…" }` | creates a task | 201, the task, and a `Location` header |
| `GET /tasks/:id` | one task | 200 |
| `PATCH /tasks/:id` with `title`, `done` or both | changes only what's sent | 200 and the changed task |
| `DELETE /tasks/:id` | removes it | 204, without a body |
| `GET /health` | says that the server is alive | 200 `{ "status": "ok" }` |

`HEAD` works wherever `GET` does, with the same headers and without a body.

## When something's wrong

Every error is JSON in the same shape: `{ "error": { "code": "not_found", "message": "…" } }`.

| Situation | Status | Code |
|---|---|---|
| unknown path, or no task with this id (`/tasks/99`, `/tasks/abc`, `/tasks/1.5`, `/tasks/`) | 404 | `not_found` |
| the path exists, but not with this method | 405 | `method_not_allowed`, and an `Allow` header |
| the body isn't declared as `application/json` | 415 | `unsupported_media_type` |
| the body is larger than 10 KB | 413 | `body_too_large` |
| the body isn't valid JSON | 400 | `invalid_json` |
| the body isn't an object, or a field is missing, wrong or unknown | 400 | `invalid_task` |
| `?done=` is something other than `true` or `false` | 400 | `invalid_filter` |
| the address can't be read (`/tasks/%E0%A4%A`) | 400 | `invalid_url` |
| a bug in our own code | 500 | `internal_error`. Details go to the log, never to the visitor |

Requests that aren't valid HTTP at all (an unknown method, no `Host` header, 20 KB of headers) are refused by Node itself, before
our code runs. Those answers have no JSON.

## The awkward cases

1. A title of only spaces is empty. `"  buy milk  "` becomes `"buy milk"`.
2. `{ "done": "yes" }` is wrong. Nothing is converted silently.
3. `{ "titel": "…" }` is a typing mistake, so we say so instead of ignoring it.
4. An empty `PATCH` (`{}`) is an error: there's nothing to change.
5. If one field of a `PATCH` is wrong, **nothing** is changed.
6. If the body is wrong **and** the task doesn't exist, the answer is 400. The body is checked first.
7. Deleting twice: the second time, it's 404.
8. A character may be cut in half between two network packets, and still has to arrive whole.
9. A body that's too large gets a real 413 answer, not a cut connection, and isn't kept in memory. The same connection can be used
   for the next request.
10. A visitor who hangs up halfway doesn't stop the server, and isn't logged as a bug.
11. On `SIGTERM` or Ctrl+C, running requests are finished first. Then the program ends with code 0.
    If they take longer than 10 seconds, it ends anyway, with code 1.
12. A `PORT` that isn't a valid port number stops the program at the start, with a clear message.
