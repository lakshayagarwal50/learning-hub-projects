# To-do

A small HTTP API for a to-do list, built by hand to learn what's underneath the frameworks. No dependencies.

| Step | What it is | Git tag |
|---|---|---|
| To-do 1 | plain `node:http`, tasks in memory | `todo-1` |

```sh
npm start      # http://127.0.0.1:3000 (PORT and HOST change that)
npm run dev    # the same, and restarts when a file changes
npm test
```

```sh
curl -X POST localhost:3000/tasks -H 'Content-Type: application/json' -d '{"title":"buy milk"}'
curl localhost:3000/tasks
```

- `RULES.md`: what it must do, including the awkward cases
- `DECISIONS.md`: what was chosen, what was rejected, and why
- `src/`: `server.js` starts and stops, `app.js` answers, `router.js` finds the way, `http.js` reads and writes JSON,
  `validate.js` checks, `tasks.js` keeps the list
