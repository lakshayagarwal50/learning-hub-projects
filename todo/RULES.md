# To-do 3: the rules

What the app must do, written before the code. The tests in `test/` check them. Not tested
automatically: the forced end after 10 seconds, and the default port, host and database address.

What's new since to-do 2: the app is built with Express. For visitors, every address and every answer stays the same, except for the
few small things listed at the end.

## A task

| Field | Type | Rules |
|---|---|---|
| `id` | number | 1, 2, 3, … Given by the server. Never used twice, even after a task is deleted |
| `title` | text | 1 to 200 characters (an emoji such as 😀 counts as one), after spaces at both ends are removed |
| `done` | true / false | `false` when the task is created |
| `createdAt` | text | When it was created, as an ISO date in UTC |

Tasks live in a MongoDB database. **They survive a restart of the program**, and so does the counter for the ids.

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

Every error is JSON in the same shape: `{ "error": { "code": "not_found", "message": "…" } }`. (One exception: number 10 at the end.)

| Situation | Status | Code |
|---|---|---|
| unknown path, or no task with this id (`/tasks/99`, `/tasks/abc`, `/tasks/1.5`, `/tasks/`) | 404 | `not_found` |
| the path exists, but not with this method | 405 | `method_not_allowed`, and an `Allow` header |
| the body isn't declared as `application/json`, is compressed, or isn't in UTF-8 (or another UTF encoding, if it says so) | 415 | `unsupported_media_type` |
| the body is larger than 10 KB | 413 | `body_too_large` |
| the body is empty, or isn't valid JSON | 400 | `invalid_json` |
| the body isn't an object, or a field is missing, wrong or unknown | 400 | `invalid_task` |
| `?done=` is something other than `true` or `false`, or is there twice | 400 | `invalid_filter` |
| the id in the address can't be read (`/tasks/%E0%A4%A`) | 400 | `invalid_url` |
| the database can't be reached, or doesn't answer in time | 503 | `database_unavailable`, usually within 10 seconds. A slow database with hundreds of visitors at once can take a little longer |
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
   for the next request. If the visitor says the size first (`Content-Length`, as browsers and curl do), the answer comes at once.
   If not, it comes when the upload has ended.
10. A visitor who hangs up halfway doesn't stop the server, and isn't logged as a bug.
11. On `SIGTERM` or Ctrl+C, running requests are finished first. Then the program ends with code 0.
    If they take longer than 10 seconds, it ends anyway, with code 1.
12. A `PORT` that isn't a valid port number stops the program at the start, with a clear message.
13. The program connects to the database **before** it lets anyone in. If that fails, it ends with code 1 and a clear message,
    which never contains the password from the address.
14. If the database goes away later, the program stays up and answers 503. `GET /health` still says `ok`, because the program
    itself is alive. When the database is back, everything works again without a restart.
15. Fifty tasks created at the same moment get fifty different ids.
16. Two changes to the same task at the same moment: neither is lost. One ticks it off, the other changes the title, and both count.
17. A 503 for a `POST`, `PATCH` or `DELETE` means "we don't know". The change may have been made, and only the answer got lost.
18. On shutdown, the connection to the database is closed last, after the running requests. One exception: if a visitor has already hung up, nobody is waiting for the answer, and their change may not be made.
19. Half an emoji in a title (possible in JSON as `\ud83d`) is replaced by `�`, already in the first answer.
20. No answer says which framework we use: there's no `X-Powered-By` header. (The same exception.)

## What visitors could notice, if they looked very closely

Express brings habits of its own. We kept these, because they do no harm. Browsers never send most of them.

1. Answers carry an `ETag`. Whoever sends it back with `If-None-Match` on a `GET` gets 304 without a body, if nothing has changed.
   (`If-None-Match: *` always gets 304.)
2. `/tasks/%31` now finds task 1. `%31` is only another way to write `1`.
3. `?done=true&done=false` is now an error (400). To-do 2 silently took the first one. And only the first 1000 fields after the
   question mark are looked at.
4. An address that can't be read, and leads nowhere anyway (`/nothing/%E0%A4%A`), is a 404 and no longer a 400.
5. A `POST` or `PATCH` that has no body at all, not even a `Content-Length: 0`, is a 415, whatever type it declares.
   An empty body sent in chunks is `invalid_task`.
6. `Content-Type` with a `charset` other than UTF is a 415. To-do 2 didn't look at it. That includes the misspelling `utf8`: it's `utf-8`.
   Real UTF-16 is understood now, and so is a byte order mark at the beginning.
7. Any `Content-Encoding` is a 415. To-do 2 didn't look at that either.
8. A body that's too large, and doesn't say its size, gets its 413 only when the upload has ended (case 9). If it never ends, a
   shutdown takes the full 10 seconds.
9. Addresses that nobody has tidied up (`/tasks/../health`) are a 404. Browsers and curl tidy them before sending.
10. A complete address that makes no sense (`GET http://[/tasks`) gets a 404 from Express itself, as a small HTML page.
