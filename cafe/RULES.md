# The café: the rules

What the app must do, written before the code. The tests in `test/` check them. Not tested automatically: the forced end after
10 seconds, and the default port, host and database address.

**Café 1** was the menu, only for reading. **Café 2** lets Meera change it: add a dish, change it, take it away. Everything that comes in is checked.
There are no logins yet (café 3), so changes need a **secret key**. And the API describes itself, in `/openapi.json`.

## A dish

| Field | Type | Rules |
|---|---|---|
| `id` | text | 24 characters, made by MongoDB |
| `name` | text | 1 to 80 characters, with at least one letter or digit. No two dishes have the same name; `Samosa` and `samosa` are the same. `cafe` and `café` aren't, as in the search (case 9) |
| `description` | text | up to 300 characters, may be empty |
| `priceInPaise` | number | a whole number from 1 to 1,000,000 (₹10,000) |
| `vegetarian` | true / false | must be given. Nobody should have to guess |
| `soldOut` | true / false | `false` unless said otherwise |
| `category` | object | `{ "slug": "snacks", "name": "Snacks" }`, or `null` if its category is gone |

Text is trimmed at both ends, and may not contain control characters, such as a line break, or half an emoji.

A **category** has a `slug` for addresses (small letters, digits and single hyphens, never twice), a `name` (1 to 40 characters), and a
position on the menu, which stays inside. No two categories have the same position. An emoji such as 😀 counts as one character, everywhere.

## The requests

| Request | Does | Success |
|---|---|---|
| `GET /dishes` | the whole menu, in the order of the categories, and by name inside each one | 200, a list |
| `GET /dishes/:id` | one dish | 200 |
| `POST /dishes` | adds a dish. **Needs the key** | 201, the dish, and its address in `Location` |
| `PATCH /dishes/:id` | changes only the fields that are sent. **Needs the key** | 200, the whole dish |
| `DELETE /dishes/:id` | takes it away. **Needs the key** | 204, without a body |
| `GET /categories` | all categories, in the order of the menu | 200, a list |
| `GET /health` | says that the server is alive | 200 `{ "status": "ok" }` |
| `GET /openapi.json` | the description of this API, for programs (OpenAPI 3.1) | 200 |

`HEAD` works wherever `GET` does. `GET /dishes` can be narrowed down. Several filters together mean **and**:

| Filter | Keeps |
|---|---|
| `?vegetarian=true` or `false` | only the vegetarian dishes, or only the others |
| `?soldOut=true` or `false` | only what's sold out, or only what can be had |
| `?category=snacks` | one category |
| `?search=paneer roll` | dishes with **every** one of these words in the name or the description |

## Sending a dish

`POST` needs `name`, `priceInPaise`, `vegetarian` and `category`. `description` (empty) and `soldOut` (`false`) may be left out. The category is sent as its slug, and comes back as an object:

```json
{ "name": "Idli", "priceInPaise": 4000, "vegetarian": true, "category": "snacks" }
```

`PATCH` takes the same fields, at least one of them, and no defaults. The `id` can't be sent. Categories can't be changed through the API.

**The key** is in the program's environment, as `MENU_KEY`: 20 to 200 visible ASCII characters, without spaces. It's sent as `Authorization: Bearer <key>`.
If no key is set, the menu is read-only.

## When something's wrong

Every error is JSON in the same shape: `{ "error": { "code": "not_found", "message": "…" } }`. `invalid_dish` also has `fields`, if single fields are
to blame, with one message for each: `{ "error": { "code": "invalid_dish", "message": "2 fields are wrong", "fields": { "name": "is missing", "priceInPaise": "…" } } }`.

| Situation | Status | Code |
|---|---|---|
| unknown path, or no dish with this id (`/dishes/abc`, `/dishes/`) | 404 | `not_found` |
| the path exists, but not with this method | 405 | `method_not_allowed`, and an `Allow` header |
| a filter has a wrong value, is there twice, or doesn't exist | 400 | `invalid_filter` |
| the id in the address can't be read (`/dishes/%E0%A4%A`) | 400 | `invalid_url` |
| the body isn't declared as `application/json`, is compressed, or isn't in UTF-8, whether it says so or not | 415 | `unsupported_media_type` |
| the body is larger than 10 KB | 413 | `body_too_large` |
| there's no body, it's empty, or it isn't valid JSON | 400 | `invalid_json` |
| the body isn't an object or is `{}` in a `PATCH`, or a field is missing, wrong or unknown, or there's no such category | 400 | `invalid_dish` |
| another dish has this name already | 409 | `name_taken` |
| the key is missing or wrong | 401 | `unauthorized`, and `WWW-Authenticate: Bearer` |
| no key is set in the program, so nobody can change anything | 403 | `read_only` |
| the database can't be reached, doesn't answer in time, or is just shutting down | 503 | `database_unavailable`, usually within 10 seconds |
| a bug in our own code | 500 | `internal_error`. Details go to the log, never to the visitor |

What isn't proper HTTP at all (a broken first line, headers that are far too large) is refused by Node before our program sees it, without JSON.

## The awkward cases

1. Dishes that are sold out **stay in the list**, with their marker. Otherwise, guests would wonder where they had gone.
2. No dishes, or none that fit: an empty list `[]` and 200. That isn't an error.
3. `?vegetarain=true` is a typing mistake, and an error. If we ignored it, a vegetarian would be shown the chicken roll.
4. `?vegetarian=yes`, `?vegetarian=` and `?vegetarian=true&vegetarian=false` are errors, too. Nothing is guessed.
5. A category that doesn't exist is an error (400), not an empty list. It's nearly always a typing mistake.
6. The search doesn't care about capital letters, nor about the order of the words. Parts of words count: `sam` finds the samosa.
7. The search takes characters literally. `.*` finds dishes with `.*` in them, and not everything. `(` doesn't crash anything.
8. The search has 1 to 50 characters, after spaces at both ends are removed. Control characters in it are an error.
9. `é` can be stored in two ways that look the same (one character, or `e` plus an accent). The search finds both. But `cafe` doesn't find `café`.
10. A filter can't smuggle a command into the database: `?vegetarian[$ne]=true` is an error.
11. A dish whose category has been removed is still shown, at the end, with `category: null`.
12. What the database adds (`_id`, `__v`) or somebody else has stored in a dish never gets out. Only the fields above do.
13. The database refuses a second dish of the same name by itself, even if two are saved at the same moment.
14. The program connects to the database and prepares the indexes **before** it lets anyone in. If that fails, it ends with code 1 and a clear
    message, which never contains the password from the address.
15. If the database goes away later, the program stays up and answers 503. `GET /health` still says `ok`. When the database is back, everything
    works again without a restart.
16. On `SIGTERM` or Ctrl+C, once the program is listening, running requests are finished first, then the database is closed, and the program ends with code 0. If it takes longer than 10
    seconds, it ends anyway, with code 1.
17. Wrong settings (`PORT`, `MENU_KEY`) stop the program at the start, before it connects. It names **all** of them at once, and never shows the key.
18. `npm run seed` only fills an **empty** database. If there's anything in it already, it changes nothing, and ends with code 1. If two run at the same
    moment, one fills it, and the other ends with code 1.
19. Addresses are strict: `/Dishes` and `/dishes/` are 404. No answer says which framework we use.

### Changing the menu

20. Nothing is converted. `"vegetarian": "no"`, `"priceInPaise": "4000"` and `"soldOut": 1` are errors. MongoDB's own helper, Mongoose, would save the first one as `false`.
21. **All** wrong fields are reported at once, each with one message. An unknown field such as `price` is an error, too.
22. A `PATCH` with only the price changes only the price. A dish that's sold out stays sold out.
23. The key is checked first of all. Without it, nobody finds out whether a dish exists or whether a body is right, and the body isn't read.
    One exception: an address that can't be read at all is a 400 first.
24. If the body is wrong **and** the dish doesn't exist, the answer is 400. The body is checked first.
25. Two requests that add the same name at the same moment: one gets 201, the other 409. That also makes a second try harmless, when the first answer was lost.
26. `PATCH` with the dish's own name, or with other capital letters in it, is fine. That isn't a second dish.
27. Two people change the same dish at the same moment: different fields are both kept. With the same field, the last one wins.
28. `DELETE` twice: the second time, it's a 404. A dish that's been deleted is gone for good.
29. After a 503 to a change, nobody knows whether it was saved. Look before trying again. (Adding is safe: case 25.)
30. The fields, limits and filters in `/openapi.json` come from the same schemas that check the input. The addresses, methods and statuses are written by hand, so tests compare
    them with what the server really does. A `GET` may also answer 304 (nothing has changed), if the visitor sends the `ETag` back.
31. A body that's too large gets a real 413 answer, not a cut connection. If it says its size at the beginning, the answer comes at once.
    Otherwise, it comes when the upload has ended. If that never happens, Node hangs up after five minutes.
32. Text that isn't UTF-8 is refused. Otherwise, `Café` would be saved as `Caf` with a � at the end, and nobody could repair that.

## What was in the first contract

In *The menu before the kitchen* (BE.01.3), Priya was promised `id`, `name`, `priceInPaise`, `vegetarian`, `soldOut`, a plain list, and `invalid_filter`.
All of that is kept. `description` and `category` were added, and adding breaks nothing.
