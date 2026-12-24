# Decisions

What was chosen, what was rejected, and why. Newest step last.

## To-do 1

**1. No framework, no dependencies.** The point is to see what Express does for us. So routing, reading bodies and errors
are written by hand. Rejected: Express (comes in to-do 3).

**2. Tasks in a `Map` in memory.** They vanish on every restart, and that's the pain that leads to a database.
Rejected: a JSON file. It would survive restarts, but bring its own problems (half-written files, lost updates), which a
database solves properly. There's no limit on the number of tasks: with one user on one computer, that's acceptable.

**3. The store knows nothing about HTTP.** `tasks.js` has five functions and no status codes. In to-do 2, this file
moves to a database. The routes stay, but `app.js` will have to `await` the store, because a database takes time. It hands out copies, so nobody can change a task behind its back.

**4. `createApp({ store })` returns a function `(req, res)`.** The store is passed in, not imported. So each test gets a fresh
list, and can pass in a broken store to see what happens on a bug.

**5. Errors are thrown, and caught in one place.** Any function can `throw new HttpError(404, …)`. `app.js` turns it into an
answer. Everything else that's thrown is a bug: logged, and answered with a 500 without details.

**6. Strict about input.** Unknown fields, wrong types and an empty `PATCH` are refused, not ignored or converted. A typing
mistake such as `titel` is noticed at once. (This is about bodies. In the address, only `done` is looked at.) Rejected: ignoring unknown fields. It's more forgiving, and hides mistakes.

**7. `PATCH`, not `PUT`.** Ticking off a task shouldn't require sending its title. Rejected: `PUT` as well, since one way is enough.

**8. The body is checked before the task is looked up.** Reading a body takes time (`await`), and the task may be deleted in
between. So we read first, and then look up and change in one go, without a gap. As a consequence, 400 beats 404.

**9. A body limit of 10 KB, and 413 without cutting the line.** The visitor should learn what's wrong. The rest of the body is
read and thrown away. Two details were found by breaking the code on purpose: without `req.resume()`, the next request on the
same connection never gets an answer. And when it's called **inside** the `for await` loop, it has no effect.

**10. Only `application/json`.** Besides being clear, it protects a little against other websites: a browser can't send this type
to a foreign server without asking first (a CORS preflight), and we don't answer that with a yes.

**11. Ids are counted up, and never reused.** Easy to read and to type. An old link to a deleted task never leads to a different
one. Rejected: UUIDs. They're useful when ids mustn't be guessable, or are made in several places.

**12. Listens on `127.0.0.1` only.** There's no login, so nobody else should get in. `HOST` changes it.

**13. Ends politely.** On `SIGTERM` and Ctrl+C: no new visitors, finish running requests, then end. Idle connections are closed,
or else each browser would keep the program alive for another 5 seconds. After 10 seconds, it ends anyway.

**14. Tests go through real HTTP.** They start a real server on a free port and use `fetch`, or a raw socket for things that `fetch`
can't do (cut characters, hanging up). Slower than calling functions, but still about a second, and they test what a visitor gets.

**15. The tests were tested.** 37 small faults were built into copies of the code, one at a time. The first round let 7 of them
through. One of those showed a real bug (decision 9). After the review below, there are 41, and
all of them are noticed.

**16. An independent review.** Somebody who hadn't written the code tried to prove it wrong. They found a server that took 6 seconds to
stop if an upload was still running after its 413, a `PORT` of `' '` that was accepted, and emojis counted twice. Each finding became a
test that failed first, and then a fix. Left as it is: broken UTF-8 in a title is stored with replacement characters.
