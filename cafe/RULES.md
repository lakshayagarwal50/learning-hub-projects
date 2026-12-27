# Café 1: the rules

What the app must do, written before the code. The tests in `test/` check them. Not tested automatically: the forced end after
10 seconds, and the default port, host and database address.

Café 1 is **the menu**, and only for reading. Nobody can log in yet, so nobody may change anything through the API either. The dishes get
into the database with `npm run seed`. Changing them comes in café 2, and "only the manager may do that" in café 4.

## A dish

| Field | Type | Rules |
|---|---|---|
| `id` | text | 24 characters, made by MongoDB |
| `name` | text | 1 to 80 characters. No two dishes have the same name; `Samosa` and `samosa` are the same |
| `description` | text | up to 300 characters, may be empty |
| `priceInPaise` | number | a whole number from 1 to 1,000,000 (₹10,000) |
| `vegetarian` | true / false | must be given. Nobody should have to guess |
| `soldOut` | true / false | `false` unless said otherwise |
| `category` | object | `{ "slug": "snacks", "name": "Snacks" }`, or `null` if its category is gone |

A **category** has a `slug` for addresses (small letters, digits and single hyphens, never twice), a `name` (1 to 40 characters), and a
position on the menu, which stays inside. No two categories have the same position. An emoji such as 😀 counts as one character, everywhere.

## The requests

| Request | Does | Success |
|---|---|---|
| `GET /dishes` | the whole menu, in the order of the categories, and by name inside each one | 200, a list |
| `GET /dishes/:id` | one dish | 200 |
| `GET /categories` | all categories, in the order of the menu | 200, a list |
| `GET /health` | says that the server is alive | 200 `{ "status": "ok" }` |

`HEAD` works wherever `GET` does. `GET /dishes` can be narrowed down. Several filters together mean **and**:

| Filter | Keeps |
|---|---|
| `?vegetarian=true` or `false` | only the vegetarian dishes, or only the others |
| `?soldOut=true` or `false` | only what's sold out, or only what can be had |
| `?category=snacks` | one category |
| `?search=paneer roll` | dishes with **every** one of these words in the name or the description |

## When something's wrong

Every error is JSON in the same shape: `{ "error": { "code": "not_found", "message": "…" } }`.

| Situation | Status | Code |
|---|---|---|
| unknown path, or no dish with this id (`/dishes/abc`, `/dishes/`) | 404 | `not_found` |
| the path exists, but not with this method | 405 | `method_not_allowed`, and an `Allow` header |
| a filter has a wrong value, is there twice, or doesn't exist | 400 | `invalid_filter` |
| the id in the address can't be read (`/dishes/%E0%A4%A`) | 400 | `invalid_url` |
| the database can't be reached, doesn't answer in time, or is just shutting down | 503 | `database_unavailable`, usually within 10 seconds |
| a bug in our own code | 500 | `internal_error`. Details go to the log, never to the visitor |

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
17. A `PORT` that isn't a valid port number stops the program at the start, with a clear message.
18. `npm run seed` only fills an **empty** database. If there's anything in it already, it changes nothing, and ends with code 1. If two run at the same
    moment, one fills it, and the other ends with code 1.
19. Addresses are strict: `/Dishes` and `/dishes/` are 404. No answer says which framework we use.

## What was in the first contract

In *The menu before the kitchen* (BE.01.3), Priya was promised `id`, `name`, `priceInPaise`, `vegetarian`, `soldOut`, a plain list, and `invalid_filter`.
All of that is kept. `description` and `category` were added, and adding breaks nothing.
