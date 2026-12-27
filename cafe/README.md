# Meera's café

The API of a small café, which grows step by step. Built with Express, Mongoose (MongoDB), Zod and TypeScript.

| Step | What it is | Git tag |
|---|---|---|
| Café 1 | the menu: list, search, filter | `cafe-1` |
| Café 2 | changing the menu: every input is checked, and the API describes itself | `cafe-2` |
| Café 3 | accounts: signing up, logging in and out, a new password | `cafe-3` |
| Café 4 | roles: customer, staff and manager. The menu key is gone | `cafe-4` |
| Café 5 | ordering ahead, the life of an order, opening hours | `cafe-5` |
| Café 6 | photos of the dishes | `cafe-6` |
| Café 7 | Sign in with Google, limits, stolen passwords, a proper log | `cafe-7` |

## Start

You need Node.js 26 and a MongoDB. With Docker, this starts one that only your own computer can reach:

```sh
docker run -d --name cafe-mongo -p 127.0.0.1:27017:27017 -v cafe-mongo:/data/db mongo:9.0
```

If you still have the one from the to-do app, use that. Two can't share a port, and the café gets a database of its own in it anyway.

```sh
npm ci
cp .env.example .env
npm run seed   # fills the empty database with Meera's menu
npm start      # http://127.0.0.1:3000
npm run dev    # the same, and restarts when a file changes
npm run check  # only the types
npm test       # the types, then the tests. Needs MongoDB, and never touches your menu
```

```sh
curl localhost:3000/dishes
curl "localhost:3000/dishes?category=snacks&vegetarian=true&soldOut=false"
curl "localhost:3000/dishes?search=paneer%20roll"
curl localhost:3000/categories
```

### Accounts

There's no website yet, and no real mail service, so the mails are printed in the terminal where the server runs. Take the token after `#token=` from there. `-c` and `-b` make curl keep
the cookie in a file, like a browser:

```sh
curl localhost:3000/signup --json '{ "email": "asha@example.com" }'
curl localhost:3000/signup/finish --json '{ "token": "<token>", "name": "Asha", "password": "chai with ginger please" }'
curl -c jar.txt localhost:3000/login --json '{ "email": "asha@example.com", "password": "chai with ginger please" }'
curl -b jar.txt localhost:3000/me
curl -b jar.txt -X POST localhost:3000/logout
```

### Roles, and changing the menu

Whoever signs up is a customer. The first manager is made on the command line. After that, log in again:

```sh
npm run make-manager -- meera@example.com
```

In the examples, `<id>` is the id of a dish, and `jar.txt` holds the cookie of somebody who may do this:

```sh
curl -b jar.txt localhost:3000/dishes --json '{ "name": "Idli", "priceInPaise": 4000, "vegetarian": true, "category": "snacks" }'
curl -b jar.txt -X PATCH localhost:3000/dishes/<id> --json '{ "soldOut": true }'
curl -b jar.txt -X DELETE localhost:3000/dishes/<id>
curl -b jar.txt localhost:3000/staff --json '{ "email": "ravi@example.com", "role": "staff" }'
curl -b jar.txt localhost:3000/staff
curl localhost:3000/openapi.json
```

(`MENU_KEY`, from café 2, is gone. You can take it out of your `.env`.)

### Sign in with Google

For practising, you don't need an account with Google. A stand-in plays Google on your own computer ([emulate](https://github.com/vercel-labs/emulate)):

1. In `.env`, take away the `#` in front of the three `GOOGLE_…` lines.
2. `npm run google` in one terminal, and `npm start` in another.
3. Open `http://localhost:3000/login/google` in the browser, and choose Asha.
4. You land on `http://localhost:3000/`. There's no website yet, so it says `not_found`. But `http://localhost:3000/me` knows who you are.

With the real Google: create an OAuth client for a web application in the [Google Cloud console](https://console.cloud.google.com), with `http://localhost:3000/login/google/callback` as the redirect URI.
Put its id and its secret into `.env`, and leave `GOOGLE_ISSUER` out. The secret never belongs into Git.

### The log

The log is JSON, one line for each request. Two ways to read it more easily:

```sh
npm start | grep '"level":"error"'
npx pino-pretty --version  # an optional tool that makes it colourful: npm start | npx pino-pretty
```

### Before it goes on the open internet

It needs HTTPS and a proxy in front of it. Set `PROXIES` to the number of your own proxies, and `APP_URL` to the real address. The limits are counted in memory: with several servers, each one would count for itself.

### Starting again

`npm run seed` only fills an empty menu. To start again from nothing, delete the café's database first. **The whole menu and all accounts are gone then.**
(`cafe-mongo` is the container's name. If you use the one from the to-do app, it's `todo-mongo`.)

```sh
docker exec cafe-mongo mongosh --quiet cafe --eval "db.dropDatabase()"
```

The files in `photos/` stay. Without the database, nobody needs them any more, so you can delete them, too.

### Orders

The café is closed until a manager has set the hours. As Meera (Monday off, just as an example):

```sh
DAY='{ "opens": "09:00", "closes": "21:00" }'
curl -b jar.txt -X PUT localhost:3000/opening-hours --json "{ \"monday\": null, \"tuesday\": $DAY, \"wednesday\": $DAY, \"thursday\": $DAY, \"friday\": $DAY, \"saturday\": $DAY, \"sunday\": $DAY }"
```

Then anybody who's logged in can order. Take the id and the price of a dish from `GET /dishes`:

```sh
curl -b jar.txt localhost:3000/orders -H 'Idempotency-Key: my-first-order' \
  --json '{ "items": [{ "dish": "<id>", "quantity": 2 }], "totalInPaise": 5000, "phone": "98765 43210" }'
curl -b jar.txt -X PATCH localhost:3000/orders/<id> --json '{ "status": "cancelled" }'
```

### Photos

As Meera, with any photo from your computer, and the id of a dish from `GET /dishes`:

```sh
curl -b jar.txt -X PUT localhost:3000/dishes/<id>/photo -F photo=@samosa.jpg
```

The answer has the photo's address in it. Open it in the browser: `http://localhost:3000/photos/….webp`. The files are in the folder `photos/` (`PHOTOS_FOLDER` in `.env`), and not in the database. Don't forget them when you make a backup.

## Using Atlas instead of Docker

The code stays the same. Only the address in `.env` changes:

1. In [MongoDB Atlas](https://www.mongodb.com/docs/atlas/getting-started/), create a free cluster and a database user, and add your own IP address to the IP access list.
2. Copy the address (`mongodb+srv://…`) into `.env` as `MONGODB_URL`. Fill in the password, and write `cafe` after the slash.
   Characters such as `@`, `/` or `:` in the password must be percent-encoded: `@` becomes `%40`.
3. For the tests: `TEST_MONGODB_URL='mongodb+srv://…' npm test`. Tests that need a direct line to MongoDB are skipped.

## The files

- `RULES.md`: what it must do, including the awkward cases
- `DECISIONS.md`: what was chosen, what was rejected, and why
- `src/`: `server.ts` starts and stops, `app.ts` puts the parts together, `database.ts` connects, `config.ts` checks the settings, `body.ts` reads JSON, `checks.ts` says what's wrong with it, `origin.ts` turns other websites away, `later.ts` does what nobody has to wait for, `queue.ts` does things one by one, `errors.ts` turns errors into answers, `limits.ts` counts attempts, `log.ts` writes the log, `openapi.ts` describes the API, `seed.ts` fills an empty menu, `make-manager.ts` makes the first manager
- `src/menu/`: `routes.ts` (addresses), `schemas.ts` (what may come in, and what goes out), `filter.ts` (checks the filters), `store.ts` (asks the database), `models.ts` (what a dish is in the database),
  `sample.ts` (Meera's menu)
- `src/accounts/`: `routes.ts` (addresses), `accounts.ts` (what happens), `schemas.ts`, `models.ts`, `password.ts` (the slow hash), `token.ts` (for cookies and links), `cookie.ts`, `mails.ts`, `roles.ts` (who may do what), `guards.ts` (asks that at the door), `stolen.ts` (the list of stolen passwords)
- `src/google/`: `client.ts` (talks to Google, and checks the ticket), `logins.ts` (who is that here?), `models.ts`, `routes.ts`
- `src/staff/`: who works here. `routes.ts`, `staff.ts`, `schemas.ts`
- `src/photos/`: `upload.ts` (reads the form), `picture.ts` (makes a clean, small photo), `folder.ts` (where the files are), `photos.ts` (file and dish together), `routes.ts`
- `src/hours/`: when orders are taken
- `src/orders/`: `status.ts` (the life of an order, in one table), `orders.ts` (what happens), `cursor.ts` (the bookmark between pages), `routes.ts`, `schemas.ts`, `models.ts`
- `practice-google.yaml`: who exists in the stand-in for Google
- `test/`: `google.test.ts` (Google), `security.test.ts` (limits, stolen passwords, the log), `photos.test.ts` (photos), `orders.test.ts` (ordering), `accounts.test.ts` (accounts), `staff.test.ts` (roles), `menu.test.ts` (what visitors see), `changes.test.ts` (changing the menu), `openapi.test.ts` (is the description true?), `config.test.ts` (settings), `models.test.ts` (what the database lets in), `program.test.ts` (starting and stopping), `outage.test.ts` (no database)
