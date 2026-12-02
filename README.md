# Tasks API: Berat Dere, 2023502168

A small backend with Deno 2, Hono, Drizzle and SQLite. Users register and log in, and
every user manages only their own tasks.

## Run it

    cp .env.example .env
    deno task dev        # API on http://localhost:8000
    deno task test       # all tests
    deno task check      # type-check
    deno fmt --check     # formatting
    deno lint            # lint (the given ui/ folder is excluded, see deno.json)

To call every route once against the running API and see the real answers:

    bash scripts/curl_examples.sh

More (see the bonus sections):

    http://localhost:8000/docs        # Swagger UI (Bonus 8)
    deno task seed                    # demo users and tasks (Bonus 5)
    deno task explain                 # index before/after (Bonus 4)
    deno task watch <email> <pass>    # live updates in the terminal (Bonus 13)
    deno task db:generate             # a new migration after changing schema.ts (Bonus 1)
    deno task start:prod              # production settings (Bonus 11)

A `tasks.db` made before Bonus 1 must be moved or deleted once; the server says so.

## Try it in a browser (given, not graded)

`ui/` is a small React page that calls the API (log in, add, advance and delete tasks).
Start the API first, then in a second terminal:

    deno task ui:install   # once
    deno task ui:dev       # UI on http://localhost:5173

## Design decisions (R8)

### Tables

| Table   | Columns                                                                                                                                                 |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users` | `id`, `email` (unique), `password_hash`, `role` (Bonus 9), `created_at`                                                                                 |
| `tasks` | `id`, `user_id` → users, `title`, `status`, `priority`, `description`, `created_at`, `deleted_at` (Bonus 2), `attachment`, `attachment_type` (Bonus 12) |

- The starter also had a `sessions` table (a random token per login). With Bonus 7 a
  signed JWT replaced it, so the table is gone from `schema.ts` and `migrate()`.
- `tasks.user_id` references `users.id` with `ON DELETE CASCADE`: when a user is deleted,
  their tasks go too, so no task is left without an owner.
- `status` and `priority` are limited twice: by Zod (a clear 400 for the client) and by a
  `CHECK` in SQL (the database refuses a bad value even if some code skips Zod).
- `description` is my own extra field: an optional note up to 500 characters.
- `created_at` is an INTEGER (Unix seconds) with the SQL default `strftime('%s','now')`. A
  JavaScript default would run once when the file loads, so every row would get the same
  time.
- `schema.ts` (what TypeScript knows) and the SQL that SQLite runs describe the same
  columns. First `migrate()` in `db.ts` had the SQL written by hand; with Bonus 1 the SQL
  files in `drizzle/` are generated from `schema.ts`, so the two cannot differ (a test
  compares every column).

### Routes

| Method and path         | Token | Success                             | Failures      |
| ----------------------- | ----- | ----------------------------------- | ------------- |
| `GET /health`           | no    | 200 `{ ok: true }`                  |               |
| `POST /auth/register`   | no    | 201 `{ id, email }`                 | 400, 409      |
| `POST /auth/login`      | no    | 200 `{ token }`                     | 400, 401      |
| `GET /api/tasks`        | yes   | 200 `{ items, page, limit, total }` | 400, 401      |
| `POST /api/tasks`       | yes   | 201 the new task                    | 400, 401      |
| `GET /api/tasks/:id`    | yes   | 200 one task                        | 400, 401, 404 |
| `PUT /api/tasks/:id`    | yes   | 200 the updated task                | 400, 401, 404 |
| `DELETE /api/tasks/:id` | yes   | 200 `{ ok: true }`                  | 400, 401, 404 |

### Why it works this way

- **Auth outside `/api`.** `requireAuth` is attached with `app.use("/api/*", ...)`. The
  auth routes are under `/auth`, so register and login stay open.
- **Every task query includes the owner.** Read, update and delete use
  `and(eq(tasks.id, id), eq(tasks.userId, userId))`. If the task belongs to someone else
  the query finds nothing and the answer is **404, not 403**: a 403 would tell the caller
  that the id exists.
- **No string-built SQL.** All queries use Drizzle operators (`eq`, `and`, `count`) or `?`
  placeholders, so user input is always a parameter.
- **Login gives one message.** A wrong email and a wrong password both answer
  `401 { "error": "invalid email or password" }`. Login only checks that the password is
  not empty (register requires 8+). For an unknown email, bcrypt still runs against a
  dummy hash, so the answer takes about as long as for a wrong password.
- **Emails are stored in lower case**, so `Berat@x.com` and `berat@x.com` are one account.
- **PUT replaces the whole task**: fields that are left out go back to their defaults
  (`description` becomes `null`).
- **One error shape.** Every failure is `{ "error": "..." }`, and validation failures add
  `"issues"` from Zod. This includes broken JSON, unknown routes (`app.notFound`), bad
  tokens and server errors (`app.onError` logs the real error and answers
  `{ "error": "internal error" }`).
- **Pagination** is validated with Zod (`z.coerce.number()`): page ≥ 1, 1 ≤ limit ≤ 100,
  defaults 1 and 20. `page=abc` or `limit=1000` is a 400, not a crash. The page and the
  `count()` for `total` use the same owner and status filter.

### Tests

`tests/auth_test.ts` and `tests/tasks_test.ts` have 15 tests for the required part that
call `app.request(...)` on a fresh temporary database each time (no server needed):
register (201, 409, 400), login (token, 401 for wrong password and unknown email), missing
or fake token (401), task CRUD, another user's task (404 for read, update and delete),
invalid status and bad body (400), pagination (page 2 holds the right item), status
filter, bad query values, and an unknown route.

## API with curl (R8)

Real output of `bash scripts/curl_examples.sh` against `deno task dev` on a fresh database
(after all bonuses, so tokens are JWTs and tasks have the bonus fields). Each answer is
followed by its HTTP status. The bonus routes have their own real curl output in their
sections below.

### GET /health

```
$ curl http://localhost:8000/health
{"ok":true}
# HTTP 200
```

### POST /auth/register

```
$ curl -X POST http://localhost:8000/auth/register -H 'content-type: application/json' -d '{"email":"berat@example.com","password":"secret123"}'
{"id":1,"email":"berat@example.com"}
# HTTP 201
```

### POST /auth/register (same email again -> 409)

```
$ curl -X POST http://localhost:8000/auth/register -H 'content-type: application/json' -d '{"email":"berat@example.com","password":"secret123"}'
{"error":"email already registered"}
# HTTP 409
```

### POST /auth/register (bad body -> 400)

```
$ curl -X POST http://localhost:8000/auth/register -H 'content-type: application/json' -d '{"email":"not-an-email","password":"123"}'
{"error":"validation failed","issues":[{"origin":"string","code":"invalid_format","format":"email","pattern":"/^(?:[A-Za-z0-9_'+\\-]+\\.)*[A-Za-z0-9_'+\\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}$/","path":["email"],"message":"Invalid email address"},{"origin":"string","code":"too_small","minimum":8,"inclusive":true,"path":["password"],"message":"Too small: expected string to have >=8 characters"}]}
# HTTP 400
```

### POST /auth/login (wrong password -> 401)

```
$ curl -X POST http://localhost:8000/auth/login -H 'content-type: application/json' -d '{"email":"berat@example.com","password":"wrong"}'
{"error":"invalid email or password"}
# HTTP 401
```

### POST /auth/login

```
$ curl -X POST http://localhost:8000/auth/login -H 'content-type: application/json' -d '{"email":"berat@example.com","password":"secret123"}'
{"token":"eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoidXNlciIsInN1YiI6IjEiLCJpYXQiOjE3OTYwNDU3MTMsImV4cCI6MTc5NjA0OTMxM30.Uu0nh8DR5TEstlwFUI0NqOeKvBYce9y2lT1Gf5h-iHk"}

$ TOKEN=eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoidXNlciIsInN1YiI6IjEiLCJpYXQiOjE3OTYwNDU3MTMsImV4cCI6MTc5NjA0OTMxM30.Uu0nh8DR5TEstlwFUI0NqOeKvBYce9y2lT1Gf5h-iHk   # copied from the answer above
```

### GET /api/tasks (no token -> 401)

```
$ curl http://localhost:8000/api/tasks
{"error":"unauthorized"}
# HTTP 401
```

### POST /api/tasks

```
$ curl -X POST http://localhost:8000/api/tasks -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"title":"Finish Assignment 5","priority":"high","description":"tests and README"}'
{"id":2,"userId":1,"title":"Finish Assignment 5","status":"todo","priority":"high","description":"tests and README","createdAt":1796045713,"deletedAt":null,"doneAt":null,"dueDate":null,"attachment":null,"attachmentType":null}

$ curl -X POST http://localhost:8000/api/tasks -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"title":"Buy coffee","status":"done"}'
{"id":3,"userId":1,"title":"Buy coffee","status":"done","priority":"medium","description":null,"createdAt":1796045713,"deletedAt":null,"doneAt":1796045713,"dueDate":null,"attachment":null,"attachmentType":null}
# HTTP 201
```

### POST /api/tasks (invalid status -> 400)

```
$ curl -X POST http://localhost:8000/api/tasks -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"title":"Bad","status":"finished"}'
{"error":"validation failed","issues":[{"code":"invalid_value","values":["todo","in-progress","done"],"path":["status"],"message":"Invalid option: expected one of \"todo\"|\"in-progress\"|\"done\""}]}
# HTTP 400
```

### GET /api/tasks

```
$ curl http://localhost:8000/api/tasks -H "Authorization: Bearer $TOKEN"
{"items":[{"id":1,"userId":1,"title":"Welcome! Add your first real task","status":"todo","priority":"medium","description":"This task was created together with your account.","createdAt":1796045712,"deletedAt":null,"doneAt":null,"dueDate":null,"attachment":null,"attachmentType":null},{"id":2,"userId":1,"title":"Finish Assignment 5","status":"todo","priority":"high","description":"tests and README","createdAt":1796045713,"deletedAt":null,"doneAt":null,"dueDate":null,"attachment":null,"attachmentType":null},{"id":3,"userId":1,"title":"Buy coffee","status":"done","priority":"medium","description":null,"createdAt":1796045713,"deletedAt":null,"doneAt":1796045713,"dueDate":null,"attachment":null,"attachmentType":null}],"page":1,"limit":20,"total":3}
# HTTP 200
```

### GET /api/tasks?page=1&limit=1&status=done

```
$ curl 'http://localhost:8000/api/tasks?page=1&limit=1&status=done' -H "Authorization: Bearer $TOKEN"
{"items":[{"id":3,"userId":1,"title":"Buy coffee","status":"done","priority":"medium","description":null,"createdAt":1796045713,"deletedAt":null,"doneAt":1796045713,"dueDate":null,"attachment":null,"attachmentType":null}],"page":1,"limit":1,"total":1}
# HTTP 200
```

### GET /api/tasks?limit=1000 (-> 400)

```
$ curl 'http://localhost:8000/api/tasks?limit=1000' -H "Authorization: Bearer $TOKEN"
{"error":"validation failed","issues":[{"origin":"number","code":"too_big","maximum":100,"inclusive":true,"path":["limit"],"message":"Too big: expected number to be <=100"}]}
# HTTP 400
```

### GET /api/tasks/2

```
$ curl http://localhost:8000/api/tasks/2 -H "Authorization: Bearer $TOKEN"
{"id":2,"userId":1,"title":"Finish Assignment 5","status":"todo","priority":"high","description":"tests and README","createdAt":1796045713,"deletedAt":null,"doneAt":null,"dueDate":null,"attachment":null,"attachmentType":null}
# HTTP 200
```

### PUT /api/tasks/2

```
$ curl -X PUT http://localhost:8000/api/tasks/2 -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"title":"Finish Assignment 5","status":"in-progress","priority":"high"}'
{"id":2,"userId":1,"title":"Finish Assignment 5","status":"in-progress","priority":"high","description":null,"createdAt":1796045713,"deletedAt":null,"doneAt":null,"dueDate":null,"attachment":null,"attachmentType":null}
# HTTP 200
```

### DELETE /api/tasks/2

```
$ curl -X DELETE http://localhost:8000/api/tasks/2 -H "Authorization: Bearer $TOKEN"
{"ok":true}
# HTTP 200
```

### GET /api/tasks/2 (after delete -> 404)

```
$ curl http://localhost:8000/api/tasks/2 -H "Authorization: Bearer $TOKEN"
{"error":"not found","requestId":"995872ec-26d5-44b4-839a-3c10d24e4664"}
# HTTP 404
```

## My own log (R8)

1. **A short wrong password returned 400 on login.** At first I used the same `min(8)`
   password schema for register and login, so a short wrong password like `"wrong"`
   returned `400` with `"Too small: expected string to have >=8 characters"` instead of
   `401`. I split it into `registerBodySchema` (`min(8)`) and `loginBodySchema`
   (`min(1)`). Now a failed login always returns `401 invalid email or password`.

2. **`deno lint` found 6 problems in the `ui/` folder.** Running `deno lint` failed on the
   given `ui/` folder with `Found 6 problems`, for example
   ``error[jsx-button-has-type]: `button` elements must have a `type` attribute``. My own
   files were clean. Since `ui/` is given and not graded, I added
   `"lint": { "exclude": ["ui/"] }` to `deno.json` instead of changing it.

3. **`PUT` erased the `description`.** When I sent a `PUT` without `description`, the
   existing description became `null`. At first I thought it was a bug, but unlike the
   `PATCH` in Week 10, `PUT` rewrites the whole record, so this is the correct behaviour.
   I added a test for exactly this case.

4. **The 409 check was too broad.** The error check in register returned
   `409 email already registered` for any database error whose message contained
   `"unique"` or `"constraint"`, so other SQLite errors (a foreign key or a `CHECK`) would
   have been hidden behind a wrong 409. I narrowed it to only `UNIQUE constraint failed`
   (also looking at `err.cause`, because Drizzle wraps the libSQL error) and let every
   other error through to `onError`.

5. **The curl script printed the JSON without its quotes.** The first version of
   `scripts/curl_examples.sh` printed each command with `echo "$*"`, so the JSON lost its
   quotes on screen, for example `-d {"title":"Bad","status":"finished"}`. The requests
   themselves still worked, but a command copied from that output into a terminal would
   break. I wrote a small `show()` function that puts quotes around arguments with JSON or
   spaces and prints `$TOKEN` instead of the real token, so every command in this README
   can be copied as it is.

6. **One curl output is missing its `# HTTP` line.** The first `POST /api/tasks` call runs
   with `-s` only, without the `-w` flag that prints the status code, because the script
   reads the new task id from its body. So only the JSON body was printed. Instead of
   writing a fake status line by hand, I left the output as it was and added this note.

## Bonuses claimed

Bonus tests: `tests/data_test.ts` (Bonus 2 to 5), `tests/api_test.ts` (Bonus 7, 8, 9, 12),
`tests/live_test.ts` (Bonus 13, 14, 16), `tests/infra_test.ts` (Bonus 1, 6) and
`tests/ops_test.ts` (Bonus 10, 11, 15). Every bonus test name starts with `Bonus N:`.

### Bonus 1: Migrations with Drizzle Kit

- `drizzle.config.ts` points Drizzle Kit at `src/schema.ts` and the `drizzle/` folder.
  `deno task db:generate` writes a new SQL file from the difference between `schema.ts`
  and the last snapshot in `drizzle/meta/`; `deno task db:migrate` applies them from the
  command line.
- `migrate()` in `src/db.ts` no longer holds hand-written `CREATE TABLE` statements. It
  calls Drizzle's `migrate(db, { migrationsFolder: "./drizzle" })` at start-up, which runs
  only the files that have not run yet and remembers them in its own table
  `__drizzle_migrations`. So `schema.ts` is the only place a table is described, and the
  SQL cannot drift from it.
- Before the first `generate` I moved the `CHECK` rules for `status`, `priority` and
  `role` into `schema.ts` (`check(...)`): otherwise the generated SQL would have lost
  them.

**First file** (`deno task db:generate`, real output):

```
2 tables
tasks 11 columns 1 indexes 1 fks
users 5 columns 1 indexes 0 fks

[✓] Your SQL migration file ➜ drizzle/0000_nosy_rachel_grey.sql 🚀
```

It creates both tables with their `CHECK`s, the foreign key with `ON DELETE cascade`, the
unique email index and the Bonus 4 index.

**The second change:** I added an optional `dueDate` ("YYYY-MM-DD") to tasks: one line in
`schema.ts` (`dueDate: text("due_date")`), the field in `TaskBody` (`z.iso.date()`), and
the create and PUT handlers. Then `deno task db:generate` again:

```
tasks 12 columns 1 indexes 1 fks
users 5 columns 1 indexes 0 fks

[✓] Your SQL migration file ➜ drizzle/0001_cheerful_pride.sql 🚀
```

and the whole file `drizzle/0001_cheerful_pride.sql` is:

```sql
ALTER TABLE `tasks` ADD `due_date` text;
```

To check that an existing database is upgraded without losing data, a small throwaway
script ran `migrate()` on a database while only `0000` existed and put a task in it; after
`0001` was generated it ran `migrate()` on the same file twice. Its real output:

```
# with only 0000
1 migration(s) applied
# after generating 0001
2 migration(s) applied
[{"id":1,"title":"made before the change","due_date":null}]
2 migration(s) applied after a second run
```

The old row is still there and simply has `due_date = null`; a second run does nothing.

**A database from before Bonus 1** (made by the old hand-written `migrate()`) already has
the tables but no record in `__drizzle_migrations`, so the first file failed with
`SQLITE_ERROR: table`tasks`already exists` — that is what happened to my own local
`tasks.db`. `migrate()` now detects that case and stops with a clear message instead:

```
error: Uncaught (in promise) Error: This database was created before the migration files (Bonus 1). Move or delete it (for example tasks.db) and start again: a new one is created.
```

Tests: both files exist and the second is the `ALTER TABLE`; `migrate` applies 2 files and
a second run changes nothing; every column in `schema.ts` exists in the migrated database
and the `CHECK` on `role` is there; `dueDate` works through the API (and a wrong format is
400); an old database is refused with the message above.

### Bonus 2: Soft delete, restore and a transaction

- **Soft delete.** `tasks` has a nullable `deleted_at` (Unix seconds). `DELETE` does not
  remove the row; it sets `deleted_at` to now. Every list, read, update and delete uses
  `liveOf(userId)` / `liveOwn(id, userId)` in `app.ts`, which add
  `isNull(tasks.deletedAt)`, so a deleted task answers 404 like one that never existed.
  The summary (Bonus 3) skips them too.
- **Restore.** `POST /api/tasks/:id/restore` sets `deleted_at` back to `null`. It needs
  the owner **and** `deleted_at IS NOT NULL`, so restoring a live task or another user's
  task is 404.
- **Transaction.** Register inserts the user and a welcome task inside
  `db.transaction(async (tx) => ...)`, using `tx` for both inserts. If anything inside
  throws, both are undone.
- **An older `tasks.db`** has no `deleted_at` column, and `CREATE TABLE IF NOT EXISTS`
  does not change an existing table, so `migrate()` adds the column once with
  `ALTER TABLE` when it is missing.
- The required-part tests count tasks exactly, so they create the app with
  `welcomeTask: false` (in `tests/helpers.ts`); the Bonus 2 tests turn it on.

Tests: a deleted task is gone from the list and is 404 for read, update and a second
delete, while the row is still in the table with a `deletedAt`; restore works and is 404
for a live task and for another user; register creates the welcome task; and the
**rollback**: the test drops the `tasks` table so the second insert fails, register
answers 500, and the `users` table is still empty — the first insert was undone.

Real run (a new user, so task 1 is the welcome task; task 2 is created, deleted and
restored; the second restore finds nothing to restore):

```
$ curl -s localhost:8767/api/tasks -H "Authorization: Bearer $TOKEN"
{"items":[{"id":1,"userId":1,"title":"Welcome! Add your first real task","status":"todo","priority":"medium","description":"This task was created together with your account.","createdAt":1796044020,"deletedAt":null},{"id":2,"userId":1,"title":"Finish Assignment 5","status":"todo","priority":"high","description":null,"createdAt":1796044020,"deletedAt":null}],"page":1,"limit":20,"total":2}
$ curl -s -X DELETE localhost:8767/api/tasks/2 -H "Authorization: Bearer $TOKEN"
{"ok":true}
$ curl -s localhost:8767/api/tasks -H "Authorization: Bearer $TOKEN"
{"items":[{"id":1,"userId":1,"title":"Welcome! Add your first real task","status":"todo","priority":"medium","description":"This task was created together with your account.","createdAt":1796044020,"deletedAt":null}],"page":1,"limit":20,"total":1}
$ curl -s -X POST localhost:8767/api/tasks/2/restore -H "Authorization: Bearer $TOKEN"
{"id":2,"userId":1,"title":"Finish Assignment 5","status":"todo","priority":"high","description":null,"createdAt":1796044020,"deletedAt":null}
$ curl -s -X POST localhost:8767/api/tasks/2/restore -H "Authorization: Bearer $TOKEN"
{"error":"not found","requestId":"984b1adf-7486-42f8-9016-caee970c253c"}
$ curl -s localhost:8767/api/me/summary -H "Authorization: Bearer $TOKEN"
{"todo":2,"in-progress":0,"done":0,"total":2}
```

### Bonus 3: Joins and the N+1 problem

`GET /api/me/summary` answers the number of live tasks per status:
`{ "todo": 2, "in-progress": 1, "done": 2, "total": 5 }`. `src/summary.ts` has two
versions. To count queries, `createDb(url, { onQuery })` passes a logger to Drizzle that
receives every SQL statement.

Real log for one user with 5 tasks:

```
naive: {"todo":2,"in-progress":1,"done":2,"total":5} 6 queries
  select "id" from "tasks" where ("tasks"."user_id" = ? and "tasks"."deleted_at" is null)
  select "status" from "tasks" where "tasks"."id" = ?
  select "status" from "tasks" where "tasks"."id" = ?
  select "status" from "tasks" where "tasks"."id" = ?
  select "status" from "tasks" where "tasks"."id" = ?
  select "status" from "tasks" where "tasks"."id" = ?
grouped: {"todo":2,"in-progress":1,"done":2,"total":5} 1 query
  select "status", count(*) from "tasks" where ("tasks"."user_id" = ? and "tasks"."deleted_at" is null) group by "tasks"."status"
```

- **Naive: 1 + N queries.** One query loads the task ids, then one query per task reads
  its status. 5 tasks = 6 queries, 1,000 tasks = 1,001 queries. Each query is a round trip
  to the database (and, with a database server, over the network), so the time grows with
  the data.
- **Grouped: always 1 query.** `GROUP BY status` lets the database do the counting and
  return at most three rows. 5 tasks or 100,000 tasks: one round trip.
- The test `the naive summary sends 1 + N queries` makes 12 tasks and checks that both
  versions give the same numbers, the naive one with 13 queries and the grouped one with
  1. The route uses only the grouped version.

### Bonus 4: Indexes and EXPLAIN

`deno task explain` (`scripts/explain.ts`) builds a temporary database with 20 users and
20,000 tasks (inserted in batches of 500), drops the index, measures, creates it and
measures again. Real output:

```
rows in tasks: 20000, rows matching user_id=7 AND status='done': 333
query: SELECT * FROM tasks WHERE user_id = ? AND status = ?   (average of 200 runs)

before plan:   SCAN tasks
before SELECT: 1.731 ms per query
before COUNT:  0.366 ms per query

after  plan:   SEARCH tasks USING INDEX idx_tasks_user_status (user_id=? AND status=?)
after  SELECT: 1.420 ms per query
after  COUNT:  0.014 ms per query
```

- **Before:** `SCAN tasks` — SQLite reads all 20,000 rows to find 333.
- **After:** `SEARCH ... USING INDEX` — it jumps straight to `user_id = 7, status = done`.
- The `COUNT` query (same filter, only a number comes back) shows the search itself: 0.366
  ms → 0.014 ms, about 26 times faster. The `SELECT *` improves less (1.73 → 1.42 ms)
  because most of its time is spent sending 333 rows back to JavaScript, which the index
  does not change. This surprised me: the plan changed a lot, the first timing hardly.
- The index is `(user_id, status)`, in that order: it serves `WHERE user_id = ?` alone
  (every list) and `WHERE user_id = ? AND status = ?` (the filter). It is in `schema.ts`
  (`index("idx_tasks_user_status")`) and in `migrate()`, and a test checks that
  `EXPLAIN QUERY PLAN` uses it.
- **What an index costs:** disk space, and extra work on every `INSERT`, on every `UPDATE`
  of `user_id` or `status`, and on every `DELETE`, because the index must be kept in order
  too. It pays off for columns that are read in `WHERE` much more often than they change.

### Bonus 5: Seed data

`deno task seed` runs `scripts/seed.ts`, which opens the same database as the app (via the
config of Bonus 11) and calls `seed()` from `src/seed.ts`: 2 demo users with 10 tasks
each.

- **Safe to rerun:** users are inserted with `onConflictDoNothing()` (the email is
  `UNIQUE`), and a user who already has tasks gets no new ones.
- **Never in production:** with `APP_ENV=production` it stops before touching anything.
- **Log in as a demo user:** `demo1@example.com` or `demo2@example.com`, password
  `demo-password`, for example in the given UI or with `curl /auth/login`.

Real output (on a fresh database, then a second time, then in production):

```
$ deno task seed
Seeded file:.../seed.db: 2 users, 20 tasks added.
Log in as demo1@example.com or demo2@example.com with the password "demo-password".
$ deno task seed
Seeded file:.../seed.db: 0 users, 0 tasks added.
Log in as demo1@example.com or demo2@example.com with the password "demo-password".
$ APP_ENV=production deno task seed
Refusing to seed a production database (APP_ENV=production).
```

The test runs `seed()` twice on a fresh database (2 users and 20 tasks, then 0 and 0), and
logs in as a demo user.

### Bonus 6: A connection pool (Postgres or SQLite)

**I did option B: my own pool on SQLite.**

- `src/pool.ts` has a generic `Pool<T>`: `acquire()` gives an idle item or waits in a
  first-come-first-served queue, `release()` hands the item straight to the next waiter
  (or puts it back), and `use(fn)` always releases in a `finally`, even if `fn` throws. It
  checks `idle.length` instead of `if (item)`, so even a falsy item would work.
- `createDbPool(url, size)` opens `size` libSQL clients on the same file and sets on each
  `PRAGMA journal_mode = WAL` (readers and the writer do not block each other),
  `PRAGMA busy_timeout = 5000` (wait up to 5 s for a lock instead of failing with
  `SQLITE_BUSY`) and `PRAGMA foreign_keys = ON` (it is per connection). For an in-memory
  URL it opens only one, because every in-memory connection would be its own empty
  database.
- **Used by every route that touches the database:** a middleware on `/auth/*`, `/api/*`
  and `/readyz` borrows one connection with `pool.use(...)` for the whole request and puts
  it in `c.var.db`; the handlers use that. `/health`, `/healthz` and `/docs` do not borrow
  one, so a busy pool never makes the liveness check fail. The purge job (Bonus 14)
  borrows one too. Without a pool (in most tests) the one database is a pool of 1.
- `main.ts` builds the pool from `POOL_SIZE` (Bonus 11 config, default 4) and runs the
  migrations on one connection before serving:

```
{"msg":"starting","env":"development","port":8772,"poolSize":4}
Listening on http://0.0.0.0:8772/ (http://localhost:8772/)
```

**Pool size: 4.** SQLite allows only one writer at a time, so more connections do not make
writes faster. A few connections let reads go on while one request writes (that is what
WAL allows) and while another one waits for bcrypt, which does not hold a connection. 4 is
small enough to keep memory and file handles low, and a test shows the app still answers
15 parallel requests through a pool of only 2.

**When all connections are busy,** a new request waits in the queue (FIFO) until one is
released; nothing fails. `pool.waiting` tells how many are waiting. A write that finds the
file locked by another connection waits up to `busy_timeout` (5 s) inside SQLite. What is
missing for production: a timeout for waiting in the queue (today a request could wait as
long as the requests before it take) and a health check of idle connections.

**Why SQLite gains little from a pool, compared with Postgres:** a Postgres connection is
a network connection to a server process — opening one costs a TCP and TLS handshake,
authentication and a new backend process, so reusing it saves a lot, and Postgres can run
many queries really in parallel. SQLite is a library inside our process reading a local
file: "opening a connection" is opening a file, a query has no network round trip, and
only one connection can write at a time anyway. So here the pool mainly limits how many
requests use the database at once and lets reads overlap a write; with Postgres it would
also save the expensive connects.

Tests: 20 jobs on a pool of 3 never run more than 3 at once, some really wait in the
queue, and all 20 finish; a job that throws still gives its connection back; 3 real SQLite
connections are in WAL mode and take 20 parallel inserts; and the app answers 15 parallel
`POST /api/tasks` through a pool of 2, all 201, with no one left waiting.

### Bonus 7: JWT instead of sessions

- `src/auth.ts`: `signToken(userId, role, secret)` makes an HS256 JWT with the user id in
  `sub`, the role in `role` (for Bonus 9), `iat`, and `exp` one hour later.
  `verifyToken(token, secret)` returns `{ userId, role }` or `null` for a bad, tampered,
  expired or foreign token. It only accepts `HS256` and requires `sub` and `exp`.
- Login answers `{ token: await signToken(...) }` and `requireAuth(secret)` calls
  `verifyToken`. The routes and all tests of the required part kept working unchanged.
- The secret is `JWT_SECRET` from the config of Bonus 11, which refuses the default and
  short secrets in production.

Real run:

```
$ curl -s -X POST localhost:8768/auth/login -H 'content-type: application/json' -d '{"email":"berat@example.com","password":"secret123"}'
{"token":"eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoidXNlciIsInN1YiI6IjEiLCJpYXQiOjE3OTYwNDQyNzksImV4cCI6MTc5NjA0Nzg3OX0.HX1uIOhjbYDYKyT_3sas7w03vSAQ2A10q5aInIWBYS8"}

$ echo $TOKEN | cut -d. -f2 | base64 -d     # the middle part is only base64, anyone can read it
{"role":"user","sub":"1","iat":1796044279,"exp":1796047879}

$ curl -s -i localhost:8768/api/tasks -H "Authorization: Bearer $TAMPERED"   # one payload character changed
HTTP/1.1 401 Unauthorized
{"error":"unauthorized"}
```

Tests: a tampered token (one character of the payload changed), an expired token (`exp`
ten seconds ago) and a token signed with another secret are all 401; the claims are `sub`,
`role` and a one-hour `exp`; and **no database query** runs to check a token (the test
counts queries with the Bonus 3 logger: a valid token on an unknown `/api` route sends 0
queries).

**Sessions versus JWT:**

|                            | Session table (starter)         | JWT (now)                                                                                  |
| -------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------ |
| Check a request            | one database lookup per request | check the signature, no lookup                                                             |
| Several servers            | all need the same database      | only the same secret                                                                       |
| Log out / block a user now | delete the row: works at once   | **not possible** until `exp`; needs a block list (which is a lookup again) or short tokens |
| Role or user changed       | seen at once                    | old token keeps the old role until it expires                                              |
| What the client can read   | a random string                 | the claims (base64, not encrypted): never put secrets in them                              |
| If the secret leaks        | nothing to forge                | anyone can sign any user: rotate the secret                                                |

The one-hour expiry is the compromise: short enough that a stolen or outdated token does
not live long, long enough that users do not log in all the time.

### Bonus 8: OpenAPI and a docs page

- The app is an `OpenAPIHono` (from `@hono/zod-openapi`), which is a normal Hono app that
  also collects route descriptions.
- `src/routes.ts` describes every route once with `createRoute`: method, path, the Zod
  schemas of the body, query and path id, and **every response**, including the 400, 401,
  403, 404, 409, 413, 415, 429 and 503 failures where they can happen. `app.ts` registers
  each one with `app.openapi(route, handler)`, and the handler reads the already-checked
  input with `c.req.valid("json" | "query" | "param")`.
- **One set of schemas.** The same Zod objects (`RegisterBody`, `TaskBody`, `ListQuery`,
  ...) validate requests and produce `/openapi.json`, so the docs cannot drift from the
  code. A test checks that `TaskBody.title` has `maxLength: 100` in the document.
- `defaultHook` turns every Zod failure into the shared
  `{ "error": "validation failed", "issues": [...] }` with 400, and `onError` turns the
  validator's "malformed JSON" exception into the same shape. A bad path id like
  `/api/tasks/abc` now also gives `validation failed` with `path: ["id"]`.
- `GET /openapi.json` serves the document (OpenAPI 3.0). A `Bearer` security scheme
  (`http`, `bearer`, `JWT`) is registered and every `/api` route is marked with it, so
  `GET /docs` (Swagger UI from `@hono/swagger-ui`) shows an **Authorize** button.
- **Try it:** `deno task dev`, open <http://localhost:8000/docs>, run
  `POST /auth/register` and `POST /auth/login` with "Try it out", copy the token, click
  **Authorize**, paste it, then run `GET /api/tasks`.

What the document contains (real output, every documented route with its response codes):

```
GET     /health ['200']
GET     /healthz ['200']
GET     /readyz ['200', '503']
POST    /auth/register ['201', '400', '409']
POST    /auth/login ['200', '400', '401', '429']
GET     /api/tasks ['200', '400', '401']
POST    /api/tasks ['201', '400', '401']
GET     /api/tasks/{id} ['200', '400', '401', '404']
PUT     /api/tasks/{id} ['200', '400', '401', '404']
DELETE  /api/tasks/{id} ['200', '400', '401', '404']
POST    /api/tasks/{id}/restore ['200', '400', '401', '404']
GET     /api/me/summary ['200', '401']
GET     /api/admin/users ['200', '401', '403']
POST    /api/tasks/{id}/attachment ['201', '400', '401', '404', '413', '415']
GET     /api/tasks/{id}/attachment ['200', '400', '401', '404']
```

**A bug the move caught:** after switching to `zod-openapi`, a `POST /api/tasks` without
`Content-Type: application/json` returned **500**: the library skips validating a JSON
body when the request does not say it is JSON, so the handler got no body and the insert
failed. Before, `c.req.json()` parsed the body whatever the header said. A test
(`validation errors keep the shared shape`) found it; the fix is the small `jsonOnly`
middleware in `routes.ts` on the four routes with a JSON body, which answers 400 in the
shared shape.

Tests: `/openapi.json` has every route, a 401 and the Bearer scheme on every `/api` route,
a 400 and a 404 on every route with an id; `/docs` serves Swagger UI; a body without a
JSON content type and a bad id are 400 `validation failed`.

### Bonus 9: Roles (RBAC)

- `users.role` is `user` (default) or `admin`, limited by an enum in `schema.ts` and a
  `CHECK` in SQL. `migrate()` adds the column to an older database.
- The role goes into the JWT as the `role` claim at login. `requireAuth` puts it next to
  `userId` in the context, so checking a role needs no database lookup either.
- `requireRole(...roles)` in `src/auth.ts` answers **401** when nobody is logged in and
  **403** when the role is not allowed. It protects `GET /api/admin/users`, which lists
  `id`, `email`, `role`, `createdAt` — never the hash.
- **How an admin comes to exist:** the `ADMIN_EMAIL` setting (validated in `config.ts`).
  The account registered with that email gets `role = 'admin'`; every other account is
  `user`. Nobody can choose their role in the register body. To be safe, set `ADMIN_EMAIL`
  to your own address and register it before anyone else can.
- A role change is seen at the next login: the old token keeps its old role for up to an
  hour (see the JWT table above).

**401 versus 403:** 401 Unauthorized means "I do not know who you are": no token, or a
token I cannot trust; logging in can fix it. 403 Forbidden means "I know exactly who you
are, and you are not allowed": logging in again does not help.

Real run (`ADMIN_EMAIL=boss@example.com`, two users registered):

```
$ curl -s -i localhost:8768/api/admin/users
HTTP/1.1 401 Unauthorized
{"error":"unauthorized"}
$ curl -s -i localhost:8768/api/admin/users -H "Authorization: Bearer $TOKEN"        # a normal user
HTTP/1.1 403 Forbidden
{"error":"forbidden"}
$ curl -s -i localhost:8768/api/admin/users -H "Authorization: Bearer $ADMIN_TOKEN"
HTTP/1.1 200 OK
{"users":[{"id":1,"email":"berat@example.com","role":"user","createdAt":1796044279},{"id":2,"email":"boss@example.com","role":"admin","createdAt":1796044279}]}
```

Tests: the three outcomes (401, 403, 200 without `passwordHash`), and a user who signs
their own token with `role: "admin"` gets 401, because they do not know the secret.

### Bonus 10: Logging and request ids

- `src/request_log.ts` is the first middleware. It makes an id with `crypto.randomUUID()`,
  lets the route run (`await next()`), then sets the `x-request-id` response header and
  prints one JSON line: `{ time, requestId, method, path, status, ms }`.
- The same id is in the body of every 404 (`notFound()` in `app.ts`) and of the 500 from
  `app.onError`, so a user can report the id and I can find the line in the log. The 500
  body only says `internal error`; the real error goes to the log with the id.
- **No password or token in the log.** Only method, path, status and time are logged:
  never a body (passwords) and never a header (tokens). `c.req.path` has no query string,
  so a token in a URL would not be logged either. I checked it with a test
  (`the log line has no password and no token`): it registers and logs in with the
  password `my-secret-pass`, captures `console.log`, and asserts that neither the password
  nor the token appears in any line.
- Tests turn the log off (`logRequests: false` in `tests/helpers.ts`), except the test
  that reads it.

Real log excerpt (`deno task start`, then `/healthz`, `/readyz`, register, five wrong
logins, one locked-out login and an unknown route):

```
{"msg":"starting","env":"development","port":8766}
{"time":"2026-11-30T12:55:13.444Z","requestId":"b1e73714-c710-4800-9c8c-bffdf0f876db","method":"GET","path":"/healthz","status":200,"ms":2}
{"time":"2026-11-30T12:55:13.458Z","requestId":"4b20c3b6-aa81-48f4-98af-37294aa16c39","method":"GET","path":"/readyz","status":200,"ms":1}
{"time":"2026-11-30T12:55:13.528Z","requestId":"5d12de36-dd12-482b-8271-831d49faecf5","method":"POST","path":"/auth/register","status":201,"ms":61}
{"time":"2026-11-30T12:55:13.586Z","requestId":"d61a746f-bc38-43ae-98ae-bec2775cb5ef","method":"POST","path":"/auth/login","status":401,"ms":51}
{"time":"2026-11-30T12:55:13.643Z","requestId":"f6a976e4-fb74-4864-b9eb-a678b61d3945","method":"POST","path":"/auth/login","status":401,"ms":51}
{"time":"2026-11-30T12:55:13.700Z","requestId":"31ca6675-54ce-49b1-a2d6-e66085e6a953","method":"POST","path":"/auth/login","status":401,"ms":50}
{"time":"2026-11-30T12:55:13.757Z","requestId":"124f400e-d347-4b23-a08d-da70c19061a1","method":"POST","path":"/auth/login","status":401,"ms":50}
{"time":"2026-11-30T12:55:13.813Z","requestId":"d30b3208-a426-48a9-8446-a3a5bfe334d0","method":"POST","path":"/auth/login","status":401,"ms":50}
{"time":"2026-11-30T12:55:13.821Z","requestId":"cbbfda11-45f0-4253-aae9-542f2b73194a","method":"POST","path":"/auth/login","status":429,"ms":0}
{"time":"2026-11-30T12:55:13.829Z","requestId":"d9ddc57e-568a-45b6-8d89-b43365c06d93","method":"GET","path":"/nope","status":404,"ms":0}
```

The 404 body for that last line carries the same id:

```
$ curl -s localhost:8766/nope
{"error":"not found","requestId":"d9ddc57e-568a-45b6-8d89-b43365c06d93"}
```

The bcrypt cost is visible in `ms`: a wrong password takes about 50 ms, the locked-out
login takes 0 ms because it is refused before bcrypt runs.

### Bonus 11: Health, readiness and configuration

- `GET /healthz` answers `200 { ok: true }` while the process runs (liveness).
  `GET /readyz` runs `SELECT 1` and answers `200 { ready: true }`, or
  `503 { ready: false }` when the database does not answer (readiness). A platform can
  restart a process that fails `/healthz` and stop sending traffic to one that fails
  `/readyz`. (`/health` from the starter still works.)
- `src/config.ts` reads `PORT`, `DATABASE_URL`, `JWT_SECRET` and `APP_ENV` once and checks
  them with one Zod schema. `main.ts` is the only place that reads the environment
  (`Deno.env.toObject()`); there is no other `Deno.env.get`. A wrong value stops the
  server at start-up with every problem listed.
- In production the default secrets (`dev-secret`, `change-me`) and secrets shorter than
  32 characters are refused.
- Env files: `.env` (local, not in the zip), `.env.test` and `.env.production`, used by
  `deno task start:test` and `deno task start:prod` with `--env-file`. `.env.production`
  contains **no secret**: the real `JWT_SECRET` must come from the environment
  (`JWT_SECRET=... deno task start:prod`).

Real output:

```
$ deno task start:prod
Task start:prod deno run -A --env-file=.env.production src/main.ts
Invalid configuration:
  JWT_SECRET: the default development secret is not allowed in production

$ PORT=abc deno task start
Task start deno run -A --env-file=.env src/main.ts
Invalid configuration:
  PORT: Invalid input: expected number, received NaN

$ curl -s -i localhost:8766/readyz
HTTP/1.1 200 OK
x-request-id: 4b20c3b6-aa81-48f4-98af-37294aa16c39
{"ready":true}
```

Tests: `/healthz` and `/readyz` (200, and 503 after the database client is closed), config
defaults, and refused configs (bad `PORT`, unknown `APP_ENV`, default and short secrets in
production).

### Bonus 12: File upload

- `POST /api/tasks/:id/attachment` reads the form with `c.req.parseBody()`:
  - no `file` field, or not a file → **400** `file required`
  - more than 1 MB → **413** `file too large (at most 1 MB)`
  - not `image/png` or `image/jpeg` → **415**. The browser's type is only a claim, so I
    also check the first bytes (PNG starts with `89 50 4E 47`, JPEG with `FF D8 FF`): a
    text file sent as `type=image/png` is refused too.
- The file is saved with `Deno.writeFile` under `crypto.randomUUID()` + `.png`/`.jpg`,
  never under the user's file name (a name like `../../src/app.ts` could otherwise write
  outside the folder). The folder is `UPLOAD_DIR` (default `./uploads`), which is in
  `.gitignore` and not in the zip. A new upload replaces the old file.
- `GET /api/tasks/:id/attachment` returns the bytes with the stored content type and
  `x-content-type-options: nosniff`, only for the owner; anyone else, or a task without an
  attachment, gets 404.

Real run (on port 8768):

```
$ curl -s -X POST localhost:8768/api/tasks/3/attachment -H "Authorization: Bearer $TOKEN" -F file=@pic.png
{"id":3,"userId":1,"title":"Task with a screenshot","status":"todo","priority":"medium","description":null,"createdAt":1796044279,"deletedAt":null,"attachment":"dcb68ac6-9b36-4655-875e-b4abfd0d7542.png","attachmentType":"image/png"}

$ curl -s -o downloaded.png -w '%{http_code} %{content_type} %{size_download} bytes\n' localhost:8768/api/tasks/3/attachment -H "Authorization: Bearer $TOKEN"
200 image/png 208 bytes
$ cmp pic.png downloaded.png && echo same file
same file

$ curl -s -i -X POST localhost:8768/api/tasks/3/attachment -H "Authorization: Bearer $TOKEN" -F file=@notes.txt
HTTP/1.1 415 Unsupported Media Type
{"error":"only PNG and JPEG images are allowed"}
$ curl -s -i -X POST localhost:8768/api/tasks/3/attachment -H "Authorization: Bearer $TOKEN" -F 'file=@notes.txt;type=image/png'
HTTP/1.1 415 Unsupported Media Type
{"error":"only PNG and JPEG images are allowed"}
$ curl -s -i -X POST localhost:8768/api/tasks/3/attachment -H "Authorization: Bearer $TOKEN" -F file=@big.png   # 1.1 MB
HTTP/1.1 100 Continue
HTTP/1.1 413 Payload Too Large
{"error":"file too large (at most 1 MB)"}
$ ls uploads/
dcb68ac6-9b36-4655-875e-b4abfd0d7542.png
```

Tests (with `FormData` and `new File([...], "a.png", { type: "image/png" })`): upload and
download give the same bytes and a generated name; no file and a text field are 400; too
large is 413; a text file and a fake PNG are 415; another user gets 404 for upload and
download; no attachment is 404.

### Bonus 13: WebSocket live updates

- `GET /ws?token=...` (in `app.ts`). A browser cannot set an `Authorization` header on a
  WebSocket, so the token travels in the query. It is checked with the same `verifyToken`
  as `requireAuth` **before** `Deno.upgradeWebSocket`: a bad token gets 401 and no socket;
  a good token on a plain HTTP request gets 426.
- `src/live.ts` keeps a `Map<number, Set<WebSocket>>`: user id → that user's open sockets
  (one per tab). A socket is added on upgrade and removed on `close`.
- After create, update (PUT and attachment upload), delete and restore, the route calls
  `hub.notify(userId, { type, task })`, which sends JSON to **that user's sockets only**.
- The request log (Bonus 10) logs `/ws` without the query, so the token never reaches the
  log.
- Limits: the socket stays open after the token expires (it is only checked at the start),
  and the `Map` lives in one process, so with several servers a change on one would not
  reach a tab connected to another (that needs a shared channel such as Redis pub/sub or
  Deno KV `watch`).

`deno task watch <email> <password>` (`scripts/watch.ts`) does what a browser tab does:
log in, open the socket, print every event. Real run: two "tabs" were open, one for Berat
and one for Bob, while a third terminal (the "other tab") changed Berat's task with curl:

```
$ curl -s -X POST localhost:8770/api/tasks -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"title":"Live demo"}'
{"id":3,"userId":1,"title":"Live demo","status":"todo","priority":"medium","description":null,"createdAt":1796045110,"deletedAt":null,"doneAt":null,"attachment":null,"attachmentType":null}
$ curl -s -X PUT localhost:8770/api/tasks/3 -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"title":"Live demo","status":"done"}'
{"id":3,"userId":1,"title":"Live demo","status":"done","priority":"medium","description":null,"createdAt":1796045110,"deletedAt":null,"doneAt":1796045110,"attachment":null,"attachmentType":null}
$ curl -s -X DELETE localhost:8770/api/tasks/3 -H "Authorization: Bearer $TOKEN"
{"ok":true}
```

Berat's tab (`API=http://localhost:8770 deno task watch berat@example.com secret123`)
printed each change within about 10 ms:

```
connected as berat@example.com, waiting for changes...
2026-11-30T13:25:10.188Z created: #3 "Live demo" (todo)
2026-11-30T13:25:10.197Z updated: #3 "Live demo" (done)
2026-11-30T13:25:10.210Z deleted: #3 "Live demo" (done)
```

Bob's tab, open at the same time, printed nothing after connecting:

```
connected as bob@example.com, waiting for changes...
```

Tests: a bad or missing token is 401 (and a plain request 426); the hub sends only to the
owner's sockets and forgets a closed one; and an end-to-end test starts a real server on a
free port, connects Alice and Bob with `new WebSocket(...)`, creates a task for Alice with
`fetch`, checks that Alice receives `created` with the title, and that Bob received
nothing.

### Bonus 14: A background job with Deno.cron

- A task now has `done_at`: set when it becomes `done` (on create or PUT), kept while it
  stays done, and cleared when it is reopened. So "done more than 30 days ago" really
  means that, not "created 30 days ago".
- `purgeOldDone(db, days, now)` in `src/purge.ts` is a plain function: one `DELETE` of the
  tasks with `status = 'done'` and `done_at` older than the cutoff, which returns the
  removed rows. It is **idempotent**: a second run right after finds nothing.
- `main.ts` registers it with `Deno.cron("purge old done tasks", PURGE_CRON, ...)`;
  `PURGE_CRON` defaults to `0 3 * * *` (every night at 03:00) and `PURGE_DAYS` to 30 (both
  in the Bonus 11 config). For the removed rows the job also deletes the cache entry
  (Bonus 16) and the attachment file (Bonus 12), then logs one JSON line with how many
  rows it removed.
- `Deno.cron` and Deno KV are unstable APIs. `"unstable": ["kv", "cron"]` in `deno.json`
  turns them on for every task (`dev`, `start`, `test`, `check`), which is the same as
  passing `--unstable-cron --unstable-kv` each time.

Real run: a database with four tasks (done 45 days ago, done 31 days ago, done 2 days ago,
still todo), started with `PURGE_CRON="* * * * *"` so the job runs every minute:

```
$ PORT=8771 DATABASE_URL=file:cron.db PURGE_CRON="* * * * *" deno run -A src/main.ts
{"msg":"starting","env":"development","port":8771}
Listening on http://0.0.0.0:8771/ (http://localhost:8771/)
{"time":"2026-11-30T13:26:00.017Z","job":"purge","days":30,"removed":2}

$ sqlite3 cron.db "select id, title, status from tasks"
3|done 2 days ago|done
4|still todo|todo
```

Tests: `purgeOldDone` with a fixed `now` removes only the task done 40 days ago, keeps the
one done 10 days ago and an old open task, and removes 0 on the second run; and `doneAt`
is set on done, kept on a second done, and cleared on reopen.

### Bonus 15: Rate limit on login

- `src/rate_limit.ts` keeps a `Map` from email to `{ failures, resetAt }`. The first
  failure opens a 60-second window; after 5 failures in that window the email is locked
  until the window ends.
- In `/auth/login` the lock is checked **before** the password, so even the right password
  gets `429` with a `Retry-After` header (seconds left). A failed login counts; a
  successful login before the lockout clears the counter; an old window starts again
  from 0. The key is the email after Zod made it lower case, so `A@x.com` and `a@x.com`
  share one counter.
- The limiter takes a clock function, so the tests move time forward instead of waiting a
  minute.

```
$ curl -s -i -X POST localhost:8766/auth/login -H 'content-type: application/json' -d '{"email":"log@example.com","password":"secret123"}'
HTTP/1.1 429 Too Many Requests
retry-after: 60
x-request-id: cbbfda11-45f0-4253-aae9-542f2b73194a
{"error":"too many failed logins, try again later"}
```

(That is the right password, after five wrong ones.)

**What this does not protect against:**

- **Several servers.** The `Map` lives in one process. With two servers behind a load
  balancer each has its own counts, so an attacker gets 5 tries per server; a restart also
  forgets everything. A shared store (Deno KV, Redis) would fix that.
- **Many emails.** It counts per email, so one attacker trying one common password on
  thousands of emails (password spraying) is never blocked. That needs a limit per IP
  address too.
- **Locking out a real user.** Anyone who knows your email can send 5 wrong passwords and
  lock you out for a minute. A short window keeps that annoying but not harmful.
- **Memory.** Every failed email stays in the `Map` until it is checked again after its
  window; with many random emails it grows. A periodic cleanup would bound it.

### Bonus 16: A cache with Deno KV

- `main.ts` opens Deno KV once (`Deno.openKv(KV_PATH)`) and passes it to `createApp`;
  tests use `Deno.openKv(":memory:")`, and without a KV store nothing is cached.
- `GET /api/tasks/:id` first reads `kv.get(["task", userId, id])`. A hit is answered at
  once (`x-cache: HIT`) without a database query. A miss loads the row, stores it with
  `kv.set(key, row, { expireIn: 60_000 })` and answers `x-cache: MISS`.
- **The key includes the user id**, so a cached task can never be served to another user:
  Bob asking for Alice's task id looks under Bob's key, finds nothing, and the database
  query (with the owner check) answers 404.
- **Invalidation:** every change to a task (PUT, DELETE, restore, attachment upload, and
  the purge job) calls `kv.delete(key)`, so the next read is a miss and gets the new row.
  Without that, a changed task could be served stale for up to 60 seconds.
- Only the single-task read is cached; the list changes with every create and has many
  page and filter combinations, so caching it would need many keys to clear.

Real run (first read, second read, update, read again):

```
$ curl -s -i localhost:8770/api/tasks/1 -H "Authorization: Bearer $TOKEN"   # first read
HTTP/1.1 200 OK
x-cache: MISS
{"id":1,"userId":1,"title":"Welcome! Add your first real task","status":"todo","priority":"medium","description":"This task was created together with your account.","createdAt":1796045108,"deletedAt":null,"doneAt":null,"attachment":null,"attachmentType":null}
$ curl -s -i localhost:8770/api/tasks/1 -H "Authorization: Bearer $TOKEN"   # second read
HTTP/1.1 200 OK
x-cache: HIT
{"id":1,"userId":1,"title":"Welcome! Add your first real task","status":"todo","priority":"medium","description":"This task was created together with your account.","createdAt":1796045108,"deletedAt":null,"doneAt":null,"attachment":null,"attachmentType":null}
$ curl -s -X PUT localhost:8770/api/tasks/1 -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"title":"Welcome, edited"}' > /dev/null
$ curl -s -i localhost:8770/api/tasks/1 -H "Authorization: Bearer $TOKEN"   # after the update
HTTP/1.1 200 OK
x-cache: MISS
{"id":1,"userId":1,"title":"Welcome, edited","status":"todo","priority":"medium","description":null,"createdAt":1796045108,"deletedAt":null,"doneAt":null,"attachment":null,"attachmentType":null}
```

Tests: the second read is a hit with **0 database queries** (counted with the Bonus 3
logger); after a PUT the read is a miss with the new title and after a DELETE it is 404,
not the cached copy; and the entry is stored under Alice's key only, so Bob gets 404.

### Bonus 17: Docker

Bonus 17: Docker.

Files: `Dockerfile` and `.dockerignore` (leaves out ui, tests, scripts, every `*.db`,
`.env`, uploads and the git folders).

What I changed compared to the Dockerfile in the handout, and why:

- **`COPY drizzle ./drizzle`**: since Bonus 1, `migrate()` reads the SQL files in
  `./drizzle` at every start. Without them the container stops with "Can't find
  meta/\_journal.json file".
- **`UPLOAD_DIR=/data/uploads` and `KV_PATH=/data/kv.sqlite3`**: the app runs as the
  non-root `deno` user, which may only write in `/data`. So the uploaded files (Bonus 12)
  and the KV cache (Bonus 16) go to the volume too, next to the database.
- **Dependencies in their own layer**: `src/deps_cache.ts` only imports the packages. It
  is copied and cached before the rest of `src/`, so a code change does not download the
  npm packages again.

Each permission flag:

| Flag            | Why the API needs it                                       |
| --------------- | ---------------------------------------------------------- |
| `--allow-net`   | to listen on port 8000                                     |
| `--allow-env`   | `src/config.ts` reads PORT, DATABASE_URL, JWT_SECRET ...   |
| `--allow-read`  | read `./drizzle`, the database and the uploaded files      |
| `--allow-write` | write the database, the uploads and the KV file in `/data` |
| `--allow-ffi`   | the libSQL client loads a native library to talk to SQLite |
| `--allow-sys`   | the libSQL client asks the OS which platform it runs on    |

KV and cron need no flag here because `"unstable": ["kv", "cron"]` in `deno.json` turns
them on, and `deno.json` is copied into the image.

Commands:

```
docker build -t tasks-api .
docker volume create tasksdata
docker run -d --rm --name tasks -p 8000:8000 -v tasksdata:/data tasks-api
curl -s -i -X POST localhost:8000/auth/register -H 'content-type: application/json' -d '{"email":"docker@example.com","password":"long-password"}'
docker stop tasks
docker run -d --rm --name tasks -p 8000:8000 -v tasksdata:/data tasks-api
curl -s -i -X POST localhost:8000/auth/register -H 'content-type: application/json' -d '{"email":"docker@example.com","password":"long-password"}'
docker image ls tasks-api
```

Real run (2 December, Docker Desktop on my Mac):

```
$ docker volume create tasksdata
tasksdata
$ docker run -d --rm --name tasks -p 8000:8000 -v tasksdata:/data tasks-api
0e50be1dea766ae80f75c753df5d97cbbb72e12850ac34a9bb1da8b76a042809
$ curl -s -i -X POST localhost:8000/auth/register -H 'content-type: application/json' -d '{"email":"docker@example.com","password":"long-password"}'
HTTP/1.1 201 Created
content-type: application/json
x-request-id: ec9ac4a0-2cb3-4fd3-92b0-3d1d77e83e62

{"id":1,"email":"docker@example.com"}
$ docker stop tasks
tasks
$ docker run -d --rm --name tasks -p 8000:8000 -v tasksdata:/data tasks-api
c8511c74c5e8a146fff4e4285c20f66baa400728d59bea283ff4aed617300183
$ curl -s -i -X POST localhost:8000/auth/register -H 'content-type: application/json' -d '{"email":"docker@example.com","password":"long-password"}'
HTTP/1.1 409 Conflict
content-type: application/json
x-request-id: ea1ec97a-26e6-4f33-a069-3fdbf77c80dc

{"error":"email already registered"}
$ docker exec tasks whoami
deno
$ docker exec tasks ls /data
kv.sqlite3
kv.sqlite3-shm
kv.sqlite3-wal
tasks.db
tasks.db-shm
tasks.db-wal
$ docker logs tasks
{"msg":"starting","env":"development","port":8000,"poolSize":4}
Listening on http://0.0.0.0:8000/ (http://localhost:8000/)
{"time":"2026-12-02T17:53:16.284Z","requestId":"ea1ec97a-26e6-4f33-a069-3fdbf77c80dc","method":"POST","path":"/auth/register","status":409,"ms":6}
$ docker image ls tasks-api
IMAGE              ID             DISK USAGE   CONTENT SIZE
tasks-api:latest   ef4855f3bfc3        429MB          105MB
```

The second container is a new one, but the same email gives 409: the user was kept in the
`tasksdata` volume. The app runs as `deno`, not root.

**Image size.** 429 MB on disk (105 MB compressed). About 100 MB is the Deno binary and
104 MB the npm packages. The packages include `drizzle-kit` and `esbuild` (about 38 MB),
which are only needed to _generate_ migrations on my laptop, never at run time. Moving
them out of the image (a separate deno.json for the container, or `deno compile` into one
binary on a slim base image) would make it smaller. What I already did: `.dockerignore`
keeps ui, tests, scripts and the local databases out of the build, and the packages are
cached in their own layer before `src/` is copied, so after a code change Docker reuses
that layer (`CACHED` in the build log) and downloads nothing.

**A problem I found.** The first run printed
`Download https://registry.npmjs.org/drizzle-orm` in `docker logs` at every start: the
container went to the internet although the packages were already in the image. With
`--cached-only` in `CMD` Deno uses only the cache, and that line is gone (the log above is
from after the fix).

### Bonus 18: Continuous integration

Bonus 18: Continuous integration.

File: `.github/workflows/ci.yml`. Every push and pull request runs `deno fmt --check`,
`deno lint`, `deno task check` and `deno task test` on a fresh Ubuntu machine that only
has Deno, so it also proves the project runs without my `.env` or database.

Runs on GitHub Actions:

- Green run (all four steps pass):
  https://github.com/beratderee/assignment5/actions/runs/46596827272
- Red run: on the branch `ci-red-demo` I changed `tests/health_test.ts` to expect `201`
  from `/health` on purpose. fmt, lint and check passed and the step `deno task test`
  failed (actual 200, expected 201):
  https://github.com/beratderee/assignment5/actions/runs/46597399281
- Then I changed the test back to `200` in the next commit, so the branch was green again,
  and merged it into `main`.

### Bonus 19: Deploy

Bonus 19: Deploy.

**Status: not deployed.** I prepared the code and the database, but Deno Deploy no longer
accepts new accounts, so I could not create the application. Below is what I did and what
happened.

What I did (2 December):

1. **A hosted database.** A file database cannot live on Deno Deploy, because its disk is
   not kept. So I created a libSQL database on Turso (free plan), region Frankfurt:
   `libsql://tasks-beratderee.aws-eu-central-1.turso.io`. The token is not in Git or in
   this README.
2. **The code reads the URL and the token from the environment.** I added
   `DATABASE_AUTH_TOKEN` to `src/config.ts` (optional, so a local file still needs
   nothing). `src/main.ts` passes it to `createDbPool`, which passes it to
   `createClient({ url, authToken })` in `src/db.ts`. `.env.example` lists it as a comment
   only.
3. **A problem I saw before it happened.** `createDbPool` (Bonus 6) sends
   `PRAGMA journal_mode = WAL`, `busy_timeout` and `foreign_keys` to every new connection.
   These are settings for a SQLite _file_ on my disk; a hosted database manages its own
   journal and locking. The new `isLocalFile()` in `src/db.ts` checks `client.protocol`
   (`"file"` for a file, `"http"` for `libsql://` and `https://`) and the PRAGMAs are only
   sent for a file.
4. **Tests** (`tests/infra_test.ts`, names start with `Bonus 19:`): a Turso URL is seen as
   hosted and a file as local (the libSQL client does not connect until the first query,
   so the test needs no network), and the token is read from the environment. All 62 tests
   pass, also on CI.
5. **Deploy.** I generated a JWT secret with `openssl rand -hex 32` (in production the
   server refuses a short or default secret, Bonus 11) and ran:

```
$ deno deploy create
Visit https://console.deno.com/auth?code=... to authorize deploying your project.
```

The plan was: source = this GitHub repository (so `.env` and `tasks.db` on my laptop are
never uploaded and every push deploys again), entrypoint `src/main.ts`, and in the
dashboard the variables `DATABASE_URL`, `DATABASE_AUTH_TOKEN`, `JWT_SECRET` and
`APP_ENV=production`.

What went wrong: after signing in with GitHub, console.deno.com showed

```
New signups are closed
Deno Deploy is winding down and will shut down in April 2027. We are no longer taking
on new customers, so it is not possible to create a new organization.
```

Only members invited to an existing organization can still use it, so the CLI could not go
further. What is ready for a deploy on any account that still works: the database, the
code and the variables above; the remaining steps would be `deno deploy create`, setting
the four variables, `deno deploy --prod`, and the curl commands for `/health`, register
and login against the public URL.

### Bonus 20: Git repository

Bonus 20: Git repository.

Repository: https://github.com/beratderee/assignment5 (public, as the instructor asked).

- `.gitignore` leaves out `.env`, every `*.db` (and the `-wal`/`-shm` files),
  `node_modules` and `uploads/`.
- `git clone` and then `deno task test` passes on a machine that has only Deno; the CI run
  above does exactly that on a fresh Ubuntu machine.
- The history is in steps: the main code on 30 November, then CI, Docker and deploy on the
  following days, each in its own commit.
