# Meera's café

The API of a small café, which grows step by step. Built with Express, Mongoose (MongoDB), Zod and TypeScript.

| Step | What it is | Git tag |
|---|---|---|
| Café 1 | the menu: list, search, filter | `cafe-1` |
| Café 2 | changing the menu: every input is checked, and the API describes itself | `cafe-2` |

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

### Changing the menu

Changes need a key. Without one, the menu is read-only. Make your own, and put it into `.env` as `MENU_KEY`:

```sh
node -p "crypto.randomBytes(32).toString('hex')"
```

Then start the server again. In the examples, replace `<key>` with yours, and `<id>` with the id of a dish:

```sh
curl localhost:3000/dishes -H "Authorization: Bearer <key>" --json '{ "name": "Idli", "priceInPaise": 4000, "vegetarian": true, "category": "snacks" }'
curl -X PATCH localhost:3000/dishes/<id> -H "Authorization: Bearer <key>" --json '{ "soldOut": true }'
curl -X DELETE localhost:3000/dishes/<id> -H "Authorization: Bearer <key>"
curl localhost:3000/openapi.json
```

### Starting again

`npm run seed` only fills an empty database. To start again from nothing, delete the café's database first. **The whole menu is gone then.**
(`cafe-mongo` is the container's name. If you use the one from the to-do app, it's `todo-mongo`.)

```sh
docker exec cafe-mongo mongosh --quiet cafe --eval "db.dropDatabase()"
```

## Using Atlas instead of Docker

The code stays the same. Only the address in `.env` changes:

1. In [MongoDB Atlas](https://www.mongodb.com/docs/atlas/getting-started/), create a free cluster and a database user, and add your own IP address to the IP access list.
2. Copy the address (`mongodb+srv://…`) into `.env` as `MONGODB_URL`. Fill in the password, and write `cafe` after the slash.
   Characters such as `@`, `/` or `:` in the password must be percent-encoded: `@` becomes `%40`.
3. For the tests: `TEST_MONGODB_URL='mongodb+srv://…' npm test`. Five tests that need a direct line to MongoDB are skipped.

## The files

- `RULES.md`: what it must do, including the awkward cases
- `DECISIONS.md`: what was chosen, what was rejected, and why
- `src/`: `server.ts` starts and stops, `app.ts` puts the parts together, `database.ts` connects, `config.ts` checks the settings, `key.ts` lets
  only Meera change things, `body.ts` reads JSON, `errors.ts` turns errors into answers, `openapi.ts` describes the API, `seed.ts` fills an empty database
- `src/menu/`: `routes.ts` (addresses), `schemas.ts` (what may come in, and what goes out), `checks.ts` (says what's wrong), `store.ts` (asks the database), `models.ts` (what a dish is in the database),
  `sample.ts` (Meera's menu)
- `test/`: `menu.test.ts` (what visitors see), `changes.test.ts` (changing the menu), `openapi.test.ts` (is the description true?), `config.test.ts` (settings), `models.test.ts` (what the database lets in), `program.test.ts` (starting and stopping), `outage.test.ts` (no database)
