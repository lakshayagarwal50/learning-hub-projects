# The café: the rules

What the app must do, written before the code. The tests in `test/` check them. Not tested automatically: the forced end after
10 seconds, and the default port, host and database address.

**Café 1** was the menu, only for reading. **Café 2** lets Meera change it: add a dish, change it, take it away. Everything that comes in is checked.
And the API describes itself, in `/openapi.json`. **Café 3** gives people accounts: signing up, logging in and out, and a new password if
the old one is forgotten. **Café 4** says who may do what: customers, staff and managers. The key is gone.
**Café 5** is what it's all for: customers order ahead, pick their food up at the counter, and pay there. No delivery, no tables, no payments in the app.
**Café 6** gives the dishes photos.
**Café 7** lets customers sign in with Google, limits how often somebody may try, refuses stolen passwords, and writes a proper log.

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
| `photo` | text | the address of its photo, such as `/photos/….webp`, or `null` |

Text is trimmed at both ends, and may not contain control characters, such as a line break, or half an emoji.

A **category** has a `slug` for addresses (small letters, digits and single hyphens, never twice), a `name` (1 to 40 characters), and a
position on the menu, which stays inside. No two categories have the same position. An emoji such as 😀 counts as one character, everywhere.

## The requests

| Request | Does | Success |
|---|---|---|
| `GET /dishes` | the whole menu, in the order of the categories, and by name inside each one | 200, a list |
| `GET /dishes/:id` | one dish | 200 |
| `POST /dishes` | adds a dish. **Managers only** | 201, the dish, and its address in `Location` |
| `PATCH /dishes/:id` | changes only the fields that are sent. **Managers**, and `soldOut` alone also **staff** | 200, the whole dish |
| `DELETE /dishes/:id` | takes it away. **Managers only** | 204, without a body |
| `PUT /dishes/:id/photo` | gives a dish a photo, or a new one. **Managers only** | 200, the whole dish |
| `DELETE /dishes/:id/photo` | takes the photo away. **Managers only** | 204, without a body |
| `GET /photos/:name` | the photo itself | 200, a WebP picture |
| `GET /categories` | all categories, in the order of the menu | 200, a list |
| `GET /health` | says that the server is alive | 200 `{ "status": "ok" }` |
| `GET /health/ready` | says that it can work, which needs the database | 200 `{ "status": "ok" }`, or 503 |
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

`PATCH` takes the same fields, at least one of them, and no defaults. The `id` and the `photo` can't be sent. Categories can't be changed through the API.

## Sending a photo

A photo doesn't come as JSON, but in a form (`multipart/form-data`) with exactly one file, in the field `photo`. It may be a JPEG, PNG or WebP, with up to 10 MB and 64 megapixels. Unpacked, it may need up to 200 MB. That only matters for unusual ones: with 16 bits for each colour, or JPEGs that get sharper while they're loading.

What we show is never the file that was sent. The café makes a new picture out of it: WebP, at most 800 pixels wide and high, the right way up, and without its hidden notes, such as the place where it was taken. If it moves, only the first picture stays. What was transparent becomes white.

## Accounts

| Field | Rules |
|---|---|
| `name` | 1 to 80 characters, with at least one letter or digit. Trimmed, and without control characters |
| `email` | a valid address, up to 254 characters. Capital letters don't count, and it's kept in small letters. Never twice |
| `password` | 15 to 200 characters, at least 5 different ones. Everything is allowed, spaces and emojis too, and nothing else is demanded |

A password is never stored, only its slow hash (Argon2id). It's never in an answer, a mail or the log. A **user** in an answer is `{ "id", "name", "email", "role" }`.

| Request | Body | Does | Success |
|---|---|---|---|
| `POST /signup` | `email` | sends a mail with a link | 202, no body, **always the same** |
| `POST /signup/finish` | `token`, `name`, `password` | opens the account | 201, the user. Not logged in yet |
| `POST /login` | `email`, `password` | logs in, on this device | 200, the user, and the cookie |
| `POST /logout` | none | logs out, on this device | 204, even if nobody was logged in |
| `GET /me` | | says who's logged in | 200, the user |
| `POST /me/password` | `current`, `password` | changes the password, and logs out all other devices | 204, and a new cookie |
| `DELETE /me/sessions` | | logs out everywhere. Open links for a new password are worthless then, too | 204 |
| `POST /password-reset` | `email` | sends a mail with a link | 202, no body, **always the same** |
| `POST /password-reset/finish` | `token`, `password` | sets the new password, and logs out everywhere | 204. Not logged in yet |

**With Google**, if the settings for it are there. The first two are opened by the browser itself, not by a script, and always send it on (303):

| Request | Does | Leads to |
|---|---|---|
| `GET /login/google` | sends the browser to Google. Only from our own pages, or typed in | Google |
| `GET /login/google/callback` | Google sends the browser back to here | `/` if they're logged in, `/connect-google` if there's an account with this address already, `/login?problem=…` if it didn't work |
| `POST /login/google/connect` with `password` | connects that account with Google, and logs in | 200, the user, and the cookie |

`problem` is `failed`, `cancelled`, `unverified_email` or `google_unavailable`. If `connect` gets a wrong password, that's a 403 `wrong_password`. After ten minutes, or ten wrong ones, it's a 400 `invalid_link`.

**The cookie** holds 32 random bytes, and nothing about the user. `HttpOnly`, `SameSite=Lax`, for the whole site, 30 days after logging in. If `APP_URL` begins with `https`, it's also `Secure` and
called `__Host-session`, otherwise `session`. The database only knows its hash.

**The links** lead to a page of the website (`APP_URL`), with the token after a `#`. They're valid for one hour, and once. The database only knows their hashes, too.

**Mails** aren't really sent yet. They're printed where the program runs.

## Roles

Everybody has exactly one role. Whoever signs up is a **customer**, and can't choose anything else.

| | Customer | Staff | Manager |
|---|---|---|---|
| read the menu (also without logging in) | yes | yes | yes |
| mark a dish as sold out, or as back | | yes | yes |
| everything else about the menu | | | yes |
| order, see their own orders, and cancel them in time | yes | yes | yes |
| see and handle all orders | | yes | yes |
| set the opening hours, and let somebody order again | | | yes |
| see and change who works here | | | yes |

| Request (all only for managers) | Body | Does | Success |
|---|---|---|---|
| `GET /staff` | | everybody who works here, managers first, then by name | 200, a list of users |
| `POST /staff` | `email`, `role` | gives a role to somebody who has an account | 201, the user, and `Location` |
| `PATCH /staff/:id` | `role` | changes the role | 200, the user |
| `DELETE /staff/:id` | | they're a customer again. The account stays | 204 |

`role` is `staff` or `manager`. The very first manager signs up like everybody else, and is then made a manager on the café's computer: `npm run make-manager -- meera@example.com`.

## Orders

| Field | Type | Rules |
|---|---|---|
| `id` | text | made by MongoDB |
| `status` | text | see below |
| `items` | list | 1 to 20 different dishes, each with `dish` (its id), `name`, `priceInPaise` and `quantity` (1 to 20). Name and price are the ones **from the moment of ordering**, for ever |
| `totalInPaise` | number | worked out by the café |
| `note` | text | one line, up to 200 characters, may be empty |
| `placedAt`, `readyAt` | date | set by the café. `readyAt` is `null` until the food is ready |
| `customer` | object | `{ "name", "phone" }`. **Only in answers to staff and managers** |

| Status | Means | Who sets it | From |
|---|---|---|---|
| `placed` | ordered, and nobody has looked at it yet | the customer | |
| `cooking` | the kitchen has accepted it | staff | `placed` |
| `ready` | waiting at the counter | staff | `cooking` |
| `collected` | picked up and paid | staff | `ready`, `not_collected` |
| `not_collected` | nobody came | staff, 30 minutes after `ready` at the earliest | `ready` |
| `cancelled` | not wanted any more | the customer, from `placed`. Staff also later, if somebody calls | `placed`, `cooking`, `ready` |
| `refused` | the kitchen can't do it | staff | `placed` |
| `expired` | nobody accepted it within 15 minutes | the café itself | `placed` |

`placed`, `cooking` and `ready` are **open**. Each customer has at most one open order.

| Request | Who | Does | Success |
|---|---|---|---|
| `POST /orders` | logged in | orders. Needs an `Idempotency-Key` | 201, the order, and its address in `Location` |
| `GET /orders` | logged in | the newest first: customers see their own, staff see all | 200, `{ "orders": […], "nextCursor": … }` |
| `GET /orders/:id` | logged in | one order | 200 |
| `PATCH /orders/:id` | logged in | `{ "status": … }`, as in the table above | 200, the order |
| `GET /opening-hours` | everybody | the hours of each day, and whether orders are taken now (`openNow`) | 200 |
| `PUT /opening-hours` | managers | sets the hours of all seven days | 200 |
| `GET /blocked-customers` | managers | who can't order ahead any more, and how often they didn't come | 200, a list |
| `DELETE /blocked-customers/:id` | managers | lets them order again | 204 |

```json
{ "items": [{ "dish": "6b30d89e22b980d0592e28c7", "quantity": 2 }], "totalInPaise": 5000, "phone": "98765 43210", "note": "No onions" }
```

`totalInPaise` is what the customer **has seen**. The café works it out itself, and only compares. `phone` has 7 to 15 digits, perhaps with a `+`, spaces or hyphens. `note` may be left out.

`GET /orders` takes `status`, `limit` (1 to 100, otherwise 20) and `cursor`, the `nextCursor` of the page before. It's `null` on the last page.

The opening hours look like this for each day from `monday` to `sunday`: `{ "opens": "09:00", "closes": "21:00" }`, or `null` for a day off. They're in the café's time zone (`TIME_ZONE`, otherwise `Asia/Kolkata`).

## When something's wrong

Every error is JSON in the same shape: `{ "error": { "code": "not_found", "message": "…" } }`. `invalid_dish` also has `fields`, if single fields are
to blame, with one message for each: `{ "error": { "code": "invalid_dish", "message": "2 fields are wrong", "fields": { "name": "is missing", "priceInPaise": "…" } } }`.

| Situation | Status | Code |
|---|---|---|
| unknown path, or no dish with this id (`/dishes/abc`, `/dishes/`), or no such photo | 404 | `not_found` |
| the path exists, but not with this method | 405 | `method_not_allowed`, and an `Allow` header |
| a filter has a wrong value, is there twice, or doesn't exist | 400 | `invalid_filter` |
| the id in the address can't be read (`/dishes/%E0%A4%A`) | 400 | `invalid_url` |
| the body isn't declared as `application/json`, is compressed, or isn't in UTF-8, whether it says so or not | 415 | `unsupported_media_type` |
| the body is larger than 10 KB | 413 | `body_too_large` |
| there's no body, it's empty, or it isn't valid JSON | 400 | `invalid_json` |
| the body isn't an object or is `{}` in a `PATCH`, or a field is missing, wrong or unknown, or there's no such category | 400 | `invalid_dish` |
| another dish has this name already | 409 | `name_taken` |
| logged in, but this role may not do it | 403 | `not_allowed`. If only some fields are forbidden, they're in `fields` |
| a manager wants to change their own role | 403 | `own_role` |
| the form doesn't have exactly one file in the field `photo`, or the file isn't a photo that we accept | 400 | `invalid_photo`, usually with `fields` |
| the photo is larger than 10 MB | 413 | `body_too_large` |
| the photo isn't sent as `multipart/form-data` | 415 | `unsupported_media_type` |
| something in an order is missing, wrong or unknown | 400 | `invalid_order`, with `fields` (without them, if it isn't an object at all) |
| no `Idempotency-Key`, or not 1 to 100 visible characters | 400 | `invalid_key` |
| this key belongs to a different order of the same customer | 422 | `key_reused` |
| too many attempts at logging in, passwords or new accounts | 429 | `too_many_attempts`, and `Retry-After` in seconds |
| there's an open order already | 409 | `open_order` |
| a dish is sold out, or not on the menu (any more) | 409 | `dish_unavailable`, with one message for each dish in `fields` |
| the total isn't what the customer has seen | 409 | `price_changed` |
| the café is closed | 409 | `kitchen_closed` |
| two orders weren't collected | 403 | `ordering_blocked` |
| the order can't get to this status from where it is | 409 | `wrong_status` |
| "not collected", but the food hasn't been ready for 30 minutes | 409 | `too_early` |
| nobody with this address has an account | 404 | `no_account` |
| this person works here already | 409 | `works_here` |
| there's nobody with this id among the staff, but perhaps among the customers | 404 | `not_found` |
| a field about an account is missing, wrong or unknown | 400 | `invalid_input`, with `fields` like `invalid_dish` |
| the link is unknown, used, or too old | 400 | `invalid_link` |
| wrong password, or no such account | 401 | `wrong_login`, **the same for both** |
| nobody is logged in, or not any more | 401 | `not_logged_in` |
| the current password is wrong, when changing it | 403 | `wrong_password` |
| a browser says that another website is behind a `POST`, `PUT`, `PATCH` or `DELETE` | 403 | `foreign_site` |
| the database can't be reached, doesn't answer in time, or is just shutting down | 503 | `database_unavailable`, usually within 10 seconds |
| something is wrong on our side: a bug, or a full disk | 500 | `internal_error`. Details go to the log, never to the visitor |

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
17. Wrong settings (such as `PORT` or `APP_URL`) stop the program at the start, before it connects. It names **all** of them at once, and never repeats a value. Only the folder for the photos is tried out a moment later, and the message says which one it is.
18. `npm run seed` only fills an **empty** menu. If there's a dish or a category already, it changes nothing, and ends with code 1. If two run at the same
    moment, one fills it, and the other ends with code 1.
19. Addresses are strict: `/Dishes` and `/dishes/` are 404. No answer says which framework we use.

### Changing the menu

20. Nothing is converted. `"vegetarian": "no"`, `"priceInPaise": "4000"` and `"soldOut": 1` are errors. MongoDB's own helper, Mongoose, would save the first one as `false`.
21. **All** wrong fields are reported at once, each with one message. An unknown field such as `price` is an error, too.
22. A `PATCH` with only the price changes only the price. A dish that's sold out stays sold out.
23. Who's asking is checked first of all. If they may not do it, they don't find out whether a dish exists or whether a body is right, and the body isn't read. (The cook may change a dish a little, and so does find out: cases 53 and 54.) After the body has arrived,
    the café asks once more: whoever was logged out while it was on its way is too late.
    Two exceptions come even earlier: an address that can't be read at all (400), and another website (case 45).
24. If the body is wrong **and** the dish doesn't exist, the answer is 400. The body is checked first. With a photo, that's only true for the form: whether it really is a photo is checked last, because that's the most work.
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

### Accounts

33. Nobody can find out who has an account. Signing up, logging in and a forgotten password give the same answer either way, and don't take noticeably longer.
34. Somebody signs up with an address that has an account already: the answer is the same 202, but the mail says so, and has a link for a new password.
35. Asha asks for an account with **Zoya's** address: only Zoya gets the link, and only she can choose the name and the password. Until then there is no account, so the address isn't blocked for her either.
36. Whoever asks for the mail can't put a word of their own into it. Otherwise, strangers could write advertisements to anybody, from our address.
37. Opening a link changes nothing. Only the `POST` with the token does. Mail programs like to open links by themselves.
38. A link still works after a password that was too short. It's used up only by success. Two at the same moment: one wins, the other gets `invalid_link`.
39. A new password, however it came about, ends all sessions and all older links for a new password, even one that's being made at that moment. The owner gets a mail about it.
    Dead links don't get in the way of new ones, and a link that was asked for afterwards goes on working.
40. At most three links are open for one address and one purpose. After that, there's the usual 202, but no mail, until one has run out. That's also true for a hundred requests at the same moment, as long as there's only one server.
41. Logging in always makes a new cookie, and ends the session that this browser had before. A cookie that we didn't make is never accepted.
42. Logging in on the phone doesn't log out the laptop.
43. `é` can be typed in two ways that look the same. In a password, both are the same, too.
44. Answers about a user aren't kept in any cache.
45. Another website can't log anybody in or out, or change anything. The browser tells us where a request comes from (`Sec-Fetch-Site`, or `Origin`). Programs such as curl send neither, and are let through:
    they don't have anybody else's cookie. This is checked before the address and the method: a foreign `PUT /dishes` gets a 403, not a 405.
46. If the mail can't be sent, the visitor doesn't notice, but the log does. When the program stops, mails that are on their way are finished first.
47. A logged-in customer can't change the menu. That needs a role (café 4).
48. `APP_URL` must begin with `https://`. Only `localhost` and `127.0.0.1` may do without.

### Roles

49. A new role counts from the next request on. It also ends all sessions and makes open links worthless: otherwise, a cookie stolen from a customer would become a manager's cookie. The person gets a mail about it.
    If somebody becomes a manager, all the other managers get one, too.
50. Setting the role that somebody has already changes nothing, logs nobody out, and isn't in the log.
51. Nobody can change their own role, not even downwards. So once there's a manager, there's always at least one. That's true however they write their id, for example in capital letters.
52. That's also true if two managers take each other's role away at the same moment: one of them is faster, and the other one gets `not_allowed`, or `not_logged_in` if they
    knock a moment later. (As long as there's only one server.) If the database hangs, such changes wait for each other, and a 503 can take longer than 10 seconds.
53. The cook sends `soldOut` together with a new price: nothing is changed, not even `soldOut`. The answer names the forbidden fields.
54. The body is checked before single fields are: a cook who sends a wrong price gets a 400, as a manager would. Only whether a category exists isn't looked up for the cook: that's a 403.
55. A manager can find out whether an address has an account (`no_account`). That's needed, and is the only exception to case 33. A customer's id isn't confirmed: `PATCH /staff/<id>` says `not_found`.
56. An account from café 3 has no role yet. It's a customer's.
57. Each successful change to the menu or the staff is one line in the log: role and id, what they did to which id, and the new role. No names, and no prices.
    It's written as soon as the change is saved, even if nobody waits for the answer any more.
58. If the last manager can't get in any more, `npm run make-manager` helps. It ends their sessions like every new role, but sends no mail and writes no line in the log: whoever runs it sees the result.

### Orders

59. A price or a name changes after somebody has ordered, or the dish is taken away: the order stays as it was.
60. The price changes while the customer is still reading the menu: 409 `price_changed`, and nothing is ordered. Nobody pays more than they've seen, and nobody can choose a price. If only the name or the description changes, the order is taken: the answer has the name in it, and it can still be cancelled.
61. The same order arrives twice, with the same key, even at the same moment: there's one order, and both get it, with a 201. That's also true if the café has closed or a dish has run out in between. A late retry shows the order as it is by then.
62. The same key with something else in the order: 422. The keys of different customers have nothing to do with each other.
63. Two different orders of one customer at the same moment: one is saved, and the other one gets `open_order`. The database makes sure of that.
64. Each status can only follow certain others. If the kitchen accepts while the customer cancels, one of them is faster, and the other one gets `wrong_status`. Never both.
65. If somebody sets a status that they may set, and the order has it already, nothing changes, and it's a 200. So a double click is harmless.
66. An order that nobody has accepted for 15 minutes is expired from that very moment on, for everybody, even if nobody had asked in between.
67. Somebody else's order, and one that doesn't exist: the same 404. A customer who wants to set a status that only staff can set gets `not_allowed`, whatever the order.
68. Staff can order, too. As their own customers, they may cancel, and as staff, they may do the rest.
69. The phone number is only in answers to staff and managers. It isn't in the log, and customers don't get it back either.
70. "Not collected" can be corrected to `collected`, if the customer comes after all. Then it doesn't count any more.
71. After two orders that weren't collected, a customer can't order ahead, not even with an order that arrives at that very moment. They can still log in, and see their orders. Once a manager allows it again, they start from zero.
72. The café is open from the minute of `opens` to the minute before `closes`. Until a manager has set the hours, it's closed. Hours past midnight aren't possible.
73. Orders that are open when the café closes can still be cooked, collected and cancelled.
74. A cursor is a closed envelope. One that can't be read is a 400 `invalid_filter`, and never an error of ours. New orders don't move the pages.
75. Each new order and each new status is one line in the log, like the changes to the menu. An order that expires isn't: nobody did that. If the database's answer gets lost, a line can be missing: the change is there, but we didn't hear about it.

These rules make ghost orders rare, and not impossible. Anybody with two mail addresses can order twice. In a small town, that's good enough.

### Photos

76. What a file **is** decides, and not what it's called, or what the browser says about it. A drawing (SVG) can contain a program, so it's refused, even if it's called `tea.jpg`.
77. A small file can unpack into a gigantic picture. So the pixels are limited, too, and photos are unpacked one after the other.
78. A new photo gets a new address. What's behind an address never changes, so browsers may keep it for a year without asking.
79. The name of the file that was sent is never used for anything.
80. A dish never points to a photo that was never saved: first the file, then the dish. If the database fails in between, a file may be left over that nobody needs.
81. A new photo, taking it away, or deleting the dish: the old file is deleted. If that fails, it's in the log, and the visitor doesn't notice. Whoever has loaded the menu a moment before may see a gap instead of the picture.
82. Several photos for the same dish at the same moment: the last one stays, and the files of the others are deleted.
83. Only files with a name that we've made up can be fetched, and always the whole photo. An error is never kept for a year.
84. An order has no photo in it. It says what was ordered, and not what it looked like.

### Sign in with Google

85. Google's permanent number for a person decides who it is, and never the address: people can change that one.
86. Somebody new gets an account without a password. An address that Google hasn't checked is refused. A name that we can't use becomes "Guest".
87. If there's an account with this address already, its password is needed once, within ten minutes. After that, both ways lead to the same account, and there's a mail about it.
88. Another website can't start the sign-in. Whoever comes back from Google must be the same browser that went there. It works once, and for ten minutes. A caught address is worthless to anybody else.
89. A stolen code is worthless, too: Google only accepts it together with a secret that never leaves the café (PKCE).
90. The ticket from Google is checked completely: the signature, who made it, for whom, until when, and that it belongs to this very login.
91. Cancelled, too late, or no Google: the visitor lands on the login page, with the reason in the address. Everything else in the café goes on.
92. Somebody without a password can get one, with "password forgotten". That also ends the connection with Google, until they've shown the new password once (case 87): the address may belong to somebody else by now.
93. The phone number doesn't come from Google. It's asked with each order, as before.

### Limits, stolen passwords and the log

94. One visitor (that is, one internet connection) has 60 tries in 15 minutes for everything about logging in, passwords and new accounts together. After that: 429 `too_many_attempts`, and `Retry-After` says how long. The menu and the orders go on.
95. One account can be tried 100 times in 15 minutes, no matter from how many computers. How many are left isn't told: that would show whether somebody else has just tried. While somebody does that, its owner can't log in with the password either. Google, "password forgotten" and devices that are logged in go on working.
96. What a visitor says about their own address is only believed if it comes from our own proxy (`PROXIES`).
97. A password from the list of stolen ones is refused wherever one is chosen. The list only gets five characters of a hash. If it doesn't answer, the café goes on without it.
98. Each request is one line in the log: method, the pattern of the address, status, duration, and a number that's also in the answer (`X-Request-Id`). No addresses, names, cookies, passwords or search words.
99. `/health` says that the program is alive, and `/health/ready` that it can work.

## What was in the first contract

In *The menu before the kitchen* (BE.01.3), Priya was promised `id`, `name`, `priceInPaise`, `vegetarian`, `soldOut`, a plain list, and `invalid_filter`.
All of that is kept. `description` and `category` were added, and adding breaks nothing.
