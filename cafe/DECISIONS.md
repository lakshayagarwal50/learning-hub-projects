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

**38. Name and password are chosen after the mail, not before.** Usually, a signup form asks for name, address and password at once. Then somebody can sign up with **Ravi's** address and a password of their own, and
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
stranger could choose the **name** on Ravi's account, because it was asked for before the mail. Now the name comes after it, like the password.

**49. Left as it is: a visitor who hangs up while the program is stopping.** Then nobody waits for the rest of their request. In one of six tries, a new password was saved, but the mail about it was lost. That would need a list
of all running requests, for a very rare moment.

**50. 344 deliberate faults, all noticed in the end.** At first, 16 weren't, and there are better tests for them now. The nicest one: "log out everywhere" logged out **everybody**. The first run was worthless, by the way:
the computer was so busy that even unchanged copies failed. Since then, an unchanged copy runs along with every 24 faults.
