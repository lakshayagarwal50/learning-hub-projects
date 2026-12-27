# Learning Hub projects

The apps built step by step in the [Learning Hub](https://learning-hub-beta-pearl.vercel.app) lessons. Each has written rules, tests, and a
file with the decisions behind the code.

| Tag | What it is | Lessons |
|---|---|---|
| `todo-1` | [To-do app](./todo), step 1: plain `node:http`, no packages, tasks in memory | HTTP server from scratch (NODE.09) |
| `todo-2` | [To-do app](./todo), step 2: the tasks move into MongoDB | MongoDB (DB.10) |
| `todo-3` | [To-do app](./todo), step 3: rebuilt with Express 5. Finished | Middleware (BE.03) |
| `todo-3.1` | A small fix: text that isn't UTF-8 is refused, instead of being saved damaged | |
| `cafe-1` | [Meera's café](./cafe), step 1: the menu, with list, search and filter (Express, Mongoose, TypeScript) | Mongoose (DB.11), REST API design (BE.04) |
| `cafe-2` | [Meera's café](./cafe), step 2: Meera changes the menu, with a key (Zod, OpenAPI) | Validation (BE.05), API contracts (BE.06) |
| `cafe-3` | [Meera's café](./cafe), step 3: signing up with a mailed link, logging in and out, forgotten passwords | Authentication (BE.08) |
| `cafe-4` | [Meera's café](./cafe), step 4: customer, staff and manager, instead of the key | Authorization (BE.09) |
| `cafe-5` | [Meera's café](./cafe), step 5: ordering ahead, the life of an order, opening hours | Modelling in MongoDB (DB.12) |
| `cafe-6` | [Meera's café](./cafe), step 6: photos of the dishes | Files & uploads (BE.07) |
| `cafe-7` | [Meera's café](./cafe), step 7: sign-in with Google, limits, stolen passwords, a log with request numbers. The café is finished | OAuth 2.0 & OpenID Connect (BE.10), Security essentials (BE.11), Testing (BE.12), Logging & monitoring (BE.13) |

The to-do app is finished. The café is growing step by step, and a blog comes after it.

## Getting the version a lesson describes

A **tag** is a bookmark on one moment in a project's history. The folders always hold the newest version, and a tag takes you back to a
finished step:

```sh
git clone --branch todo-1 https://github.com/lakshayagarwal50/learning-hub-projects.git
cd learning-hub-projects/todo
npm test
```

(Git mentions a "detached HEAD". That's normal here: you're looking at a bookmark. `git switch main` takes you to the newest version.)

To see only what a step changed: `git diff todo-1 todo-2`.

You need Node.js 26, and from `todo-2` on, a MongoDB. [`todo/README.md`](./todo/README.md) shows how to start one with Docker, or use Atlas.
For the café, it's in [`cafe/README.md`](./cafe/README.md).

## Licence

[MIT](./LICENSE): read it, clone it, change it, use it. This covers the code in this repository. The lessons themselves have their own terms.
