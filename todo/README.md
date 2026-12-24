# To-do

A small HTTP API for a to-do list. It was first built by hand, to learn what's underneath the frameworks, and then rebuilt with Express.
Two dependencies: `express`, and `mongodb`, the official driver.

| Step | What it is | Git tag |
|---|---|---|
| To-do 1 | plain `node:http`, tasks in memory | `todo-1` |
| To-do 2 | the same, with the tasks in MongoDB | `todo-2` |
| To-do 3 | the same, rebuilt with Express 5 | `todo-3` |

## Start

You need Node.js 26 and a MongoDB. With Docker, this starts one that only your own computer can reach:

```sh
docker run -d --name todo-mongo -p 127.0.0.1:27017:27017 -v todo-mongo:/data/db mongo:9.0
```

(Later: `docker stop todo-mongo` and `docker start todo-mongo`. The tasks stay, they're in the volume.)

```sh
npm ci
cp .env.example .env
npm start      # http://127.0.0.1:3000
npm run dev    # the same, and restarts when a file changes
npm test       # needs MongoDB, and never touches your own tasks
```

```sh
curl -X POST localhost:3000/tasks -H 'Content-Type: application/json' -d '{"title":"buy milk"}'
curl localhost:3000/tasks
```

## Using Atlas instead of Docker

[MongoDB Atlas](https://www.mongodb.com/docs/atlas/getting-started/) is MongoDB as an online service, with a free size. The code stays exactly the same. Only the address changes:

1. In Atlas, create a free cluster and a database user, and add your own IP address to the IP access list.
2. Copy the address it shows you (`mongodb+srv://…`) into `.env` as `MONGODB_URL`. Fill in the password, and write `todo` after the slash.
   Characters such as `@`, `/` or `:` in the password must be percent-encoded: `@` becomes `%40`.
3. For the tests: `TEST_MONGODB_URL='mongodb+srv://…' npm test`. They create and remove databases of their own, so the user needs the right to do that.
   Two tests that cut the connection are skipped, because they need MongoDB on your own computer.

Every question now travels over the internet, so everything is a little slower, the tests most of all. If the program can't connect, it's
usually the IP access list: your address at home changes now and then.

## The files

- `RULES.md`: what it must do, including the awkward cases
- `DECISIONS.md`: what was chosen, what was rejected, and why
- `src/`: `server.js` starts and stops, `app.js` says which address leads where, `body.js` reads JSON, `errors.js` turns errors into
  answers, `validate.js` checks, `tasks.js` keeps the list, `database.js` connects to MongoDB
- `test/`: `tasks.test.js`, `http.test.js` and `server.test.js` have been there since step 1, `database.test.js` came with MongoDB, and
  `express.test.js` with Express
