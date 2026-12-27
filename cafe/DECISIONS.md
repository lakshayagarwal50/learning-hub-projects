# Decisions

What was chosen, what was rejected, and why. Newest step last. The café builds on what the to-do app decided
([its list](../todo/DECISIONS.md)): strict input, errors in one place, connecting before opening the door, tests through real HTTP. Only what's new is here.

## Café 1

**1. TypeScript, run by Node directly.** Dishes, and later orders and roles, travel through many functions, and the compiler checks each step. Node 26 strips the
types by itself, so there's no build step. But Node doesn't check them: `npm test` runs `tsc` first. Rejected: JavaScript, as in the to-do app.

**2. Mongoose.** MongoDB takes anything, even a dish that costs `"cheap"`. A schema says what a dish is, in one place, and `populate` fetches the
category along with it. Rejected: the plain driver (we know it now, and what it lacks), and MongoDB's own schema validation, which is
harder to read and to change.

**3. Only reading.** There's no login yet, so the API has nothing that changes the menu. `npm run seed` fills it. Rejected: writing now and
protecting it later. Something open "for the time being" tends to stay open.

**4. The first contract is kept, and the ids are MongoDB's own.** Priya was promised a plain list and five fields, and gets them. The ids are text with 24 characters. Rejected:
1, 2, 3, … as in the to-do app. A counter costs an extra question for each new dish, and nobody types a dish's id.

**5. No pages.** `GET /dishes` sends the whole menu. A café has 50 dishes, not 50,000, and a phone filters 50 faster than it can ask again.
Orders will need pages, because they never stop growing.

**6. An unknown filter is an error.** Most APIs ignore it. But `?vegetarain=true` would then show the chicken roll to a vegetarian, and look
as if it had worked. The price: a link with an extra `?utm_source=…` fails. For an API, that's acceptable.

**7. Categories are documents of their own.** A dish holds only the category's id. So a category can be renamed or moved in one place, and an empty one still exists. Rejected: the
category's name as text in every dish. For a menu this small, that would work too. The price is a second question to the database, which `populate` asks.

**8. Sorted by name in the database, by category in the program.** A category's position is in another collection, so sorting a dish by it would need a join
(`$lookup`, in café 5). With 50 dishes, JavaScript does it in no time.

**9. A simple search with `$regex`.** It has to look at every dish, and for 50 that's fine. Rejected: MongoDB's text index. It only finds whole words, so
`sam` wouldn't find the samosa while somebody is still typing.

**10. The visitor's search text is never a pattern.** `RegExp.escape` makes a dot a dot. Without it, `(` would be a 500, and a nasty pattern could keep the
database busy. Trying it out showed one more: a `\0` in the text makes MongoDB itself complain, so control characters are refused.

**11. The unique name is an index, not a check.** "Look first, then save" has a gap in between, and two people can slip through it. The index ignores capital letters.
Mongoose's `unique` isn't validation: it only builds this index. So the program waits for it before it lets anyone in.

**12. `strict: 'throw'` and `strictQuery: 'throw'`.** By default, Mongoose drops unknown fields without a word when it saves. When it searches, a mistyped field
simply finds nothing. (With `strictQuery: true`, it's dropped there too, and the search finds **everything**.) We'd rather have an error.

**13. `createConnection`, not `mongoose.connect`.** Most examples use one global connection. Ours is passed in, like the store in the to-do app, so each
test has a database of its own.

**14. `lean()` for everything that's only read.** It gives plain objects instead of Mongoose documents, which are heavier and can do things nobody needs here. `toDish`
then picks field by field what goes out.

**15. Folders by topic, layers by file.** `src/menu/` has everything about the menu: `routes.ts` (HTTP), `filter.ts` (checks), `store.ts` (database), `models.ts` (schemas). Orders will
get a folder of their own. Rejected: one folder for all routes, another for all models, because then every change touches four folders.

**16. The routes are mounted without a prefix.** `app.use(menuRoutes(menu))`, and the full address is in each route. Under `app.use('/dishes', …)`, `/dishes/` would be found as well, in spite of
`strict`. And a router doesn't inherit the app's strictness. It has to be told again.

**17. The tests were tested.** 105 small faults were built in, one at a time. Three went unnoticed at first. One showed a gap in the tests (sorting without regard
to capital letters). Two showed code that did nothing, which is gone now. After the review below, there are 120, and all of them are noticed.

**18. An independent review.** Somebody who hadn't written the code sent about 130 odd requests, and found nothing wrong there. But two `npm run seed` at the same moment could leave the
menu there twice, and then the program didn't start any more: decision 11 had been forgotten in `sample.ts`. Also fixed: `null` got past the schema, two categories could share a
position, emojis were counted twice, a database that was just shutting down gave a 500, and decision 12 gave a wrong reason.

**19. Left as it is: Mongoose converts.** `vegetarian: 'no'` is saved as `false`, and `priceInPaise: '1e3'` as `1000`. As long as only the seed writes, it does no harm. In
café 2, strangers send dishes, and then the check at the border has to be stricter than the schema. The same goes for updates: Mongoose doesn't validate those by default.

## Café 2

**20. Zod checks at the border.** Mongoose converts what it gets (decision 19), and it only sees what has already got in. Zod says no to `"no"`, `"4000"` and unknown fields, and names all
mistakes at once. The checks, the TypeScript types and `/openapi.json` are made from the same schemas, in `menu/schemas.ts`. Rejected: checking by hand, as in the to-do app. With one
field that works well, but with six and a description of the API, everything would be written down three times.

**21. The Mongoose schemas stay as they are.** They're the second lock: `npm run seed`, and later other programs, don't come in through the front door. The price: the limits are there twice.
The tests check both.

**22. A change has no defaults.** `newDish.partial()` looks like the obvious way to describe a change. But in Zod, the defaults still apply: a new price for a sold-out dish would quietly put
it back on sale. So the fields are written without defaults, and only `newDish` adds them.

**23. One secret key for changes, until there are logins.** Rejected: leaving it open, even for a while (decision 3). The key is sent as `Authorization: Bearer`, so a foreign website can't make
Meera's browser send it along, as it could with a cookie. No key set means read-only, never "open for everybody". It's compared through hashes with `timingSafeEqual`, so the time doesn't give
away how much of it is right. Over the internet, it needs HTTPS.

**24. The key comes before everything else.** Before the body is read, and before the dish is looked up. So a stranger learns nothing, and can't make us work either.

**25. 400 for a wrong field, and not 422.** Both are common. One status for "your request is wrong" is simpler, and the code says the rest: `invalid_dish`, with `fields`.

**26. `PATCH`, and no `PUT`.** Meera changes a price, and not a whole dish. A `PUT` would have to bring every field along, and one that's been forgotten would be reset.

**27. Saved in a single step.** `findByIdAndUpdate` with `$set`, and only the fields that were sent. Rejected: load, change, `save()`. That also works with Mongoose, but asks twice. And whether the
name is free is decided by the unique index, not by looking first (decision 11).

**28. The last one wins.** If two people change the same field of the same dish, the second change counts. Rejected for now: `If-Match` with a version. One manager doesn't need it.

**29. No `Idempotency-Key` for dishes.** The name is unique, so a second try gets a 409 and does no harm. Orders will need one.

**30. The settings are checked, too.** `config.ts` reads them once, with Zod, and names everything that's wrong. The messages never repeat a value, because it may be a secret.

**31. OpenAPI 3.1, made from the schemas.** The fields and limits can't drift away from the checks. The addresses and statuses are still written by hand, so tests provoke every one of them on the real server, and compare. Rejected:
a package that builds it all. It would be the biggest dependency in the project, for about 100 lines. The answers are described as open: a new field doesn't break the promise.

**32. The filters use Zod, too,** so they're in `/openapi.json` with their limits. What visitors see is the same as in café 1. `filter.ts` has become `checks.ts`.

**33. The tests were tested again.** 225 small faults, one at a time. Ten went unnoticed at first. Most of them only changed a message, or were caught by the second lock (decision 21), so
the tests now also ask the first lock on its own. One was in a comment. In the end, all of them are noticed.

**34. A second independent review.** About 400 odd requests, and no 500. But one of them did harm: a `Café` in an old encoding (Latin-1) was accepted, and saved as `Caf�`. Express reads such bytes
without complaining, and we had only looked at what the header says. Now the bytes themselves are checked. Also fixed: no body at all got a misleading 415, wrong statuses in `/openapi.json`
went unnoticed, and the test for "the key comes first" would have passed with the key second.

**35. Left as it is.** `npm run seed` also refuses to run if `PORT` is wrong, although it doesn't need it: one file, one check. Characters that change the direction of writing are allowed in names,
because Arabic and Hebrew need them.

## Café 3

**36. Sessions in the database, and no JWT.** The cookie holds a random number, and the server looks up who that is. So logging out works at once, on every device. A JWT would save the lookup, but it's valid until
it expires, whatever happens. With one server and one database, the lookup takes about a millisecond. Rejected as well: a short token plus a refresh token. That's twice as much to get wrong, for something we don't need.

**37. Argon2id from Node itself.** It's the first choice of OWASP, and `node:crypto` has it since version 24.7, so there's no package to install. We use the least that OWASP recommends (19 MiB, 2 rounds, 1 lane): about 20 ms
here. The settings are saved with each hash, so they can be raised later.

**38. Name and password are chosen after the mail, not before.** Usually, a signup form asks for name, address and password at once. Then somebody can sign up with **Zoya's** address and a password of their own, and
wait until he clicks on "confirm" without thinking. From then on, they share an account. Here, only the owner of the mailbox ever chooses anything. Two more things get simpler: there are no unconfirmed accounts
that have to be cleared away, and nobody can block an address. The price: one more step for the visitor.

**39. Nobody finds out who has an account.** The same status, the same text, and about the same time. When signing up and resetting, everything that depends on the answer happens after it. When logging in without an account,
we calculate a hash for nothing. The price: "This address is taken" would be friendlier. The mail says it instead.

**40. A number instead of deleting.** Each user has a `version`, and sessions and links remember it. "Log out everywhere" adds one, in a single step together with the new password. Rejected: deleting all sessions. A login that has
just checked the **old** password could still save its session a moment after the deleting, and a thief would stay in.

**41. Tokens are stored as hashes, too.** Whoever reads a stolen backup can't log in with it. SHA-256 is enough: nobody can guess 32 random bytes, however fast they are. A password is different, people choose it.

**42. 15 characters, and hardly any other demands.** (Only 5 different ones, against `aaaaaaaaaaaaaaa`.) That's what NIST asks for if the password is all there is (SP 800-63B-4, 2025). "One digit, one capital letter" leads to `Password1`. We don't check a list of stolen
passwords yet: a good one is too big, or a service on the internet. Café 7 decides that.

**43. `SameSite=Lax`, and we also ask where a request comes from.** `Lax` keeps other websites from sending the cookie along with a `POST`. But a neighbour such as `blog.cafe.example` counts as the same site. `Sec-Fetch-Site` tells them apart,
and it also stops somebody from logging a visitor in to **their** account. Rejected: a CSRF token. That needs more code on both sides, for the same result in all browsers since 2023.

**44. No parser for cookies.** We need one cookie, and that's one line. `cookie-parser` would be one more package.

**45. The key stays.** There are logins now, but no roles. If a login were enough, every customer could change the prices. Café 4 brings roles, and then the key goes.

**46. Mails are only printed.** A real mail service needs an account and a secret of its own. `SendMail` is a single function, so there's one place to change later.

**47. Left for café 7: a limit on attempts.** Without it, somebody can try passwords all day long, or make the server calculate hashes until nobody else gets a turn. So the café stays on `127.0.0.1` until then.
At most three open links per address and purpose keep at least the mailboxes from being flooded.

**48. An independent review.** It found two bugs in the links for a new password. Dead links still counted as open: a thief who had changed the password could thereby keep the owner from getting a new link for an hour.
And whoever clicked on an old link destroyed the new one along with it. Also fixed: under heavy load, the time gave away who has an account. 1000 requests at the same moment got 96 mails instead of three. And a
stranger could choose the **name** on Zoya's account, because it was asked for before the mail. Now the name comes after it, like the password.

**49. Left as it is: a visitor who hangs up while the program is stopping.** Then nobody waits for the rest of their request. In one of six tries, a new password was saved, but the mail about it was lost. That would need a list
of all running requests, for a very rare moment.

**50. 344 deliberate faults, all noticed in the end.** At first, 16 weren't, and there are better tests for them now. The nicest one: "log out everywhere" logged out **everybody**. The first run was worthless, by the way:
the computer was so busy that even unchanged copies failed. Since then, an unchanged copy runs along with every 24 faults.

## Café 4

**51. Roles, and one table.** `roles.ts` says what each role may do. All other files ask for a **permission** (`may(role, 'change the menu')`), and never for a role. If the staff may do more one day, one line changes.
Rejected: `if (user.role === 'manager')` in many places. Then nobody can say any more who may do what. Also rejected: roles and permissions in the database, to be put together by the manager. Three fixed roles are enough for a café.

**52. One role each.** Meera is a manager, and may do everything that staff may do. The table repeats that, instead of having one role inherit from another: it's three lines.

**53. The menu key is gone.** It couldn't say who it was, and couldn't be taken away from one person only. The first manager is made on the command line: whoever can do that has access to the database anyway.
Rejected: "the first one to sign up is the manager" (a race that a stranger can win), and a manager's password in the settings.

**54. The role isn't in the cookie.** It's read from the database with every request, along with the session. So it counts at once, and nobody can write one into their cookie. That's one more advantage over a JWT (decision 36).

**55. A new role ends all sessions.** OWASP recommends a new session whenever somebody may do more. It's the version number from café 3, so it costs nothing. We do it for every change, also downwards: one rule is easier than two.

**56. Nobody changes their own role.** That's simpler than counting the managers, and has the same effect: the last one can't disappear. For two at the same moment, the changes wait in a queue, and each one asks again whether
the person is still a manager. The queue came from the links in café 3, and is now a file of its own. With two servers, it would have to be a transaction.

**57. Staff may change one field.** `PATCH /dishes/:id` lets staff in, and then looks at the fields. Rejected: an address of its own, such as `POST /dishes/:id/sold-out`. That would be a second way to change the same thing, and Priya's page
sends `soldOut` anyway.

**58. 401 or 403.** Not logged in: 401, "log in and try again". Logged in, but not allowed: 403, trying again doesn't help. We could also hide `/staff` behind a 404, but everybody can read in `/openapi.json` that it exists.

**59. A log of changes.** With the key, nobody knew who had made the samosas cost one rupee. Now there's a line for each change, with ids and no names. Proper logging comes in café 7.

**60. Asking twice, before the body and after it.** The first time, so that strangers can't send us anything big. The second time, because a body can take minutes, if somebody wants it to. Before, a request that was
opened in time still worked after "log out everywhere". A gap of a few milliseconds stays. For the staff, the queue closes it, as far as roles are concerned.

**61. An independent review.** It found three real bugs. A manager could change their own role by writing their id in **capital letters**: MongoDB takes them for the same id, and our `===` didn't. In the end, nobody was a manager any more.
A request with a slowly sent body outlived logging out (decision 60). And whoever hung up at once was missing from the log, because it was written after the answer. Also new since then: all managers hear of a new manager.

**62. Left as it is: managers don't have to type their password again** when they change roles. With a stolen cookie, a thief could make their own account a manager. Now at least the real managers get a mail at once.
Asking for the password again would be the next step, if the café were a bank.

**63. 428 deliberate faults, all noticed in the end.** At first, about ten weren't. The best one: without the queue for links, a hundred requests at the same moment still got only three mails, because HTTP had pulled them apart.
Now the test calls the function itself. Not counted: faults that change nothing, such as comparing an address in capital letters. The model turns it into small letters anyway.

## Café 5

**64. An order is a receipt.** Name and price are copied into it. Rejected: only the dish's id, with the price looked up later. Then every price change would rewrite the past, and a dish that's gone would leave a hole.

**65. The customer sends the total they've seen, and we only compare it.** Believing it would let anybody choose a price. Leaving it out would mean that somebody sees 25 on the page, and pays 30 at the counter.

**66. "One open order each" is a unique index,** over the open ones only (a partial index). Rejected: looking first, and then saving. Two requests at the same moment would both find nothing.

**67. An `Idempotency-Key`, kept in the order itself.** It's looked up before anything else: a retry gets its order, even if the café has closed in the meantime. There's no separate list of keys to be tidied up.

**68. One table for the statuses** (`status.ts`): from where, to where, and who. The condition goes into the update, so looking and changing are one step. For café 5, `cooking` means "accepted by the kitchen": a separate status for that would be one more click for Ravi, and tell nobody anything new.

**69. No timer for expired orders.** Before anybody looks at orders, the old ones are set to `expired`, in one update. Nobody can tell the difference, and there's nothing that can stop running, or run twice on two servers.
The price: a `GET` sometimes writes. And whoever looks straight into the database sees some orders as `placed` that aren't any more.

**70. Orders that weren't collected are counted, and not kept as a number in the account.** A counter would have to go up, and down again when Ravi corrects a mistake. One day, it'd be wrong. "Allow again" marks the old ones as forgiven, so nothing is lost.

**71. `/blocked-customers` is a list, and taking somebody off it is a `DELETE`.** That needs no new verbs. Whoever is on it follows from the orders.

**72. Opening hours: one document with seven days, and a time zone from the settings.** The server may run anywhere, so its own clock doesn't count. The clock itself comes from outside (`now`), so tests can move it.
Until a manager has set the hours, the café is closed: no by default, as with the roles. Rejected, for now: hours past midnight, two shifts, holidays. For a day off, Meera sets the day to `null`.

**73. `GET /orders` has pages from the first day,** with a cursor. Adding them later would break every app that expects everything.

**74. The phone number isn't checked.** That would need text messages, and an account for them. Staff see it if they have to call. It isn't in the customer's own answer: they know it, and what isn't sent can't leak.

**75. No payment, so no-shows are possible.** That was decided with the owner: rules that fit a small town, instead of a payment provider. Anybody with two mail addresses can order twice.

**76. One customer's orders stand in a queue** (`createQueues()`). The same order can arrive twice at once, and in between, a dish runs out. Without the queue, one answer was "ordered", and the other one "sold out".
It only knows about this one program. With two servers, the unique indexes still guarantee one order, but this rare wrong answer would be possible again.

**77. "Blocked" is checked before and after saving.** If the second order becomes "not collected" while a new one is being saved, the new one is taken back. Rejected: a transaction. It'd need a replica set, for this one case.

**78. If a dish gets another name at the same price, the order is taken.** The answer has the name in it, and the customer can cancel until the kitchen accepts. Comparing names as well would refuse an order because of a corrected typing mistake.

**79. The log is written by the program, not by the database.** If the line to the database breaks at the wrong moment, a change can be saved without a line in the log. A log that can't miss anything would have to be saved together with the change.

**80. Independent review** by somebody who hadn't written the code: the example settings didn't start (`Asia/Kolkata` isn't in the list from `Intl.supportedValuesOf()`), a dish called `__proto__` got past the check, and three races between two looks at the database (76, 77, and "too early" at the counter).
All fixed, with a test each. 78 and 79 are the two limits that we've kept.

**81. 568 deliberate faults, all noticed by the tests** (140 of them new). Four of the new ones got through at first, three because the tests sent two requests at once and hoped. Now they decide themselves what happens when.

## Café 6

**82. Photos are files in a folder, and the dish only has the name.** Rejected: the photo inside the document. Every look at the menu would carry megabytes out of the database, and a document can't have more than 16 MB.
Not a storage service (S3) either, for now: it'd need an account, and costs money. `folder.ts` is the only file that would change.

**83. Multer reads the form,** and keeps the file in memory. The format is old and full of traps, so we don't read it ourselves. In memory, because nothing should be saved before we know what it is. With 10 MB, and only for managers, that's fine. For videos, it wouldn't be.

**84. Sharp makes a new picture out of every photo.** That solves four things at once: 4 MB from a phone become about 100 KB, the place where it was taken is gone, whatever was hidden behind the picture is gone, and every photo has the same format.
We don't keep the original. If Meera wants larger photos one day, she has to send them again. Rejected: several sizes. The menu needs one.

**85. The first bytes are checked before sharp gets to see the file.** Sharp can also open drawings (SVG) and many rare formats. What it never sees can't do any harm.

**86. A random name for each file,** and never the one that was sent: no `../`, no two `IMG_1.jpg`, and the address changes with the photo. That's why it can be kept for a year (`immutable`).

**87. First the file, then the dish, then delete the old file.** Files and database can't be changed in one step. In this order, the worst that can happen is a file that nobody needs.

**88. `PUT`, and an address of its own.** The photo isn't a field in the JSON: base64 would make it a third larger, and the whole dish would have to wait for it. `PUT`, because sending it twice leads to the same result as sending it once: one photo.

**89. The whole photo, or nothing.** At first, `res.sendFile` delivered the photos. It can do more than we need: parts of a file, and conditions. An odd `Range` header led to an error, and this error said "keep me for a year".
Now we read the file first, and only then say how long it may be kept. For 100 KB, nobody needs parts.

**90. Not only the pixels count, but also what each of them needs.** The review had a PNG with exactly 64 megapixels that needed 580 MB instead of 200. So we work out the memory beforehand, from what the file says at its beginning.
We don't use the time limit of `sharp`: in the review, it was passed without anything happening. With 200 MB as the limit, no photo takes long.

**91. Limits we know about.** The queue has no maximum, so a manager who sends fifty photos at once has to wait, and each one that's waiting needs up to 10 MB. If the program crashes in the middle, a file may be left over, and nobody tidies it up yet.
A slightly damaged JPEG is refused, even if other programs still show it.

**92. 285 deliberate faults, all noticed in the end:** 93 for this step, and 192 older ones in the files that have changed. At first, 13 new ones got through. Two of them showed that two of Multer's limits did nothing that the third didn't do already, so they're gone.

**93. The tests don't wait for nothing.** One file with real waiting times took 19.6 of the 20.7 seconds. Now the limits can be passed in: the tests use one second instead of three, and small pictures instead of 64 megapixels. One test each makes sure that the real program has the real limits.
Tests that start the program run side by side, and share what Node has compiled.

## Café 7

**94. A ready-made stand-in for Google,** `emulate`, on the reader's computer. Rejected: one of our own (somebody would have to check that it behaves like Google), and only the real Google (everybody would need an account and a project there). It's for development only, with an exact version, because it's still young.

**95. Sign-in is written by hand, about 250 lines.** This is a project for learning, and every step can be seen. In a company, we'd take a finished library such as `openid-client`: there's a lot to get wrong here.
It speaks OpenID Connect, and nothing that only Google has. Other providers differ in details, though: some want the secret in a header, or send `aud` as a list.

**96. PKCE, although we have a secret of our own.** The current advice (RFC 9700) is to use it everywhere. It costs three lines.

**97. The address bar gets a fingerprint, and the cookie the secret.** In the first draft, both had the same value. Then whoever caught the address could have made the cookie from it, and PKCE wouldn't have helped: our own server would have added the secret.

**98. The same address isn't enough to connect two accounts.** The password is needed once. Rejected: connecting at once, because Google says that the address is checked. That's common, but then the café would be only as careful as everybody who ever gives out addresses.

**99. `express-rate-limit`, counting in memory.** After a restart, everybody starts at zero, and two servers would count separately. For one small café, that's enough. Its limits stand in front of the slow password hash.

**100. Two limits, because there are two attacks:** one computer that tries many accounts, and many computers that try one. The second limit has a price: an attacker can keep somebody from logging in with their password. That's why it's high (100), and why the other ways in stay open.

**101. The list of stolen passwords is asked over the internet** (Have I Been Pwned). The whole list has many gigabytes. Five characters of the hash fit hundreds of passwords, so nobody there learns which one it was. If the list doesn't answer, we go on: a missing list shouldn't close the café.

**102. The log has the pattern `/orders/:id`, and not the address.** The code from Google and what people search for are in addresses. Errors only bring their name, message and story along: a database error can have a whole document inside.

**103. Two questions about health.** Alive (`/health`): if not, restart it. Ready (`/health/ready`): if not, send visitors elsewhere, but don't restart it. A restart doesn't repair a database.

**104. No OpenTelemetry and no Sentry in the café.** With one program and one database, the log with a number for each request is enough. The lesson shows what they're for.

**105. "Password forgotten" ends the connection with Google.** Found in the review: somebody signs in with Google and a work address, leaves the company, and the address goes to somebody else. The new owner chose a new password, and the old one still got in with Google, for ever.
Whoever has proved with a mail that the address is theirs now decides. Changing the password while logged in doesn't touch the connection.

**106. Independent review** by somebody who hadn't written the code: nobody got into somebody else's account directly, but there were nine findings, all fixed. The largest is 105. Two others: a foreign page could use up a visitor's tries with hidden pictures, and the header with "tries left" gave away whether somebody else had just logged in.

**107. 369 deliberate faults, all noticed in the end:** 179 for this step, and 190 older ones in the files that have changed. At first, 15 got through. Two were lines that nobody needed, so they're gone. Six others had something in common: each part had good tests, but none checked that `server.ts` really connects them. Now one test starts the whole program with unusual settings, and looks at whether each of them arrives.

**108. Pino gets a copy of the request's number.** It writes the data of a line into the object that `mixin` returns. That was the request's own storage, so an error stuck to every later line of the same request. No test and no reviewer had noticed it, only a look at a real log.
