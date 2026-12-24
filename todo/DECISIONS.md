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

## To-do 2

**17. MongoDB, with the official driver and nothing on top.** `mongodb` is the first dependency. It speaks MongoDB's own protocol, which nobody
should write by hand. Rejected for now: Mongoose, which adds schemas. It comes with the café, once we've felt what's missing.

**18. The visitors notice nothing.** Same addresses, same answers. Except for one test that only made sense in memory (the store handing out
copies), the checks for to-do 1 stayed as they were; only their setup changed. Only `tasks.js` was rewritten, and `app.js` got its `await`s, as announced in decision 3.

**19. Ids stay 1, 2, 3, …, counted in a `counters` collection.** MongoDB would make its own ids, such as `67694f0c8b0e4a7d2c1f9e55`, without any
counter. That's the usual choice, and the café will use it. Here it would change every address. The price: one more question to the database
for each new task, and a gap in the numbers if saving fails after counting.

**20. Change in one step.** `findOneAndUpdate` finds and changes inside the database. Rejected: read the task, change it in JavaScript, save it whole.
Then two changes at the same moment could overwrite each other. The same goes for the counter.

**21. `createdAt` is stored as a date, not as text.** The database can compare and sort dates. Turned into JSON, it looks as before.

**22. Connect first, then open the door.** A server without its database can't do anything useful, so it doesn't start. If the database goes away
**later**, the server stays up and answers 503, and recovers by itself.

**23. Three time limits of 3 seconds.** By default, the driver waits 30 seconds for a server, and for ever for an answer. A test with a frozen
connection showed that one limit isn't enough. Without `waitQueueTimeoutMS`, five requests at once took 14 seconds, although every
other limit was 2. A fourth limit, for connecting, turned out to change nothing, so it went out again. And the option that promises to do it all, `timeoutMS`, has no effect in driver 7.10: it only prints a warning.

**24. Driver 7.10, not 8.0.** 8.0.0 was four days old. A new major version can wait until others have found its mistakes. Mongoose 9 uses 7.x too.

**25. The address comes from `MONGODB_URL`.** So the same code works with Docker, with Atlas, or with any other MongoDB. It contains a password,
so it never appears in our messages, and `.env` stays out of Git.

**26. Each test gets a database of its own.** With a random name, removed afterwards. So tests can run side by side, and never touch real tasks.
Rejected: an imitation of the database. It would only test our idea of MongoDB, and the frozen connection would never have been found.

**27. The tests were tested again.** 59 small faults, and all are noticed. Two weren't at first: a setting that did nothing (now gone), and a
database that **stays** away (now a test). Three unchanged copies ran along as a control. That was worth it: in the first run, every fault
seemed to be caught, but only because MongoDB itself had given up under hundreds of leftover test databases.

**28. An independent review.** It found that the tests could never have run on Atlas (names too long, no direct line), that a password with an `@`
in it could partly appear in an error message, and that half an emoji gave two different answers. Each is fixed. Left as it is: if the
database user is deleted while the program runs, visitors get a 500 and not a 503. That's a mistake in the setup, and we want to notice it.
