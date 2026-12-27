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
