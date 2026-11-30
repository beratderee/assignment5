// Berat Dere - 2023502168
// Tests for Bonus 2 (soft delete, restore, transaction), Bonus 3 (summary, N+1),
// Bonus 4 (index) and Bonus 5 (seed).
import { assert, assertEquals, assertMatch } from "@std/assert";
import { count, eq } from "drizzle-orm";
import { WELCOME_TITLE } from "../src/app.ts";
import { tasks, users } from "../src/schema.ts";
import { DEMO_EMAILS, DEMO_PASSWORD, seed } from "../src/seed.ts";
import { summaryGrouped, summaryNaive } from "../src/summary.ts";
import {
  type App,
  freshApp,
  freshSetup,
  jsonRequest,
  registerAndLogin,
} from "./helpers.ts";

async function createTask(app: App, token: string, body: Record<string, unknown>) {
  const res = await jsonRequest(app, "/api/tasks", { method: "POST", body, token });
  assertEquals(res.status, 201);
  return await res.json();
}

// ---------- Bonus 2: Soft delete, restore and a transaction ----------

Deno.test("Bonus 2: a deleted task is hidden everywhere but the row stays", async () => {
  const { app, db } = await freshSetup();
  const { token } = await registerAndLogin(app, "a@example.com");
  const task = await createTask(app, token, { title: "soon deleted" });
  await createTask(app, token, { title: "stays" });

  const del = await jsonRequest(app, `/api/tasks/${task.id}`, {
    method: "DELETE",
    token,
  });
  assertEquals(await del.json(), { ok: true });

  const list = await (await jsonRequest(app, "/api/tasks", { token })).json();
  assertEquals(list.total, 1);
  assertEquals(list.items[0].title, "stays");
  assertEquals((await jsonRequest(app, `/api/tasks/${task.id}`, { token })).status, 404);
  const put = await jsonRequest(app, `/api/tasks/${task.id}`, {
    method: "PUT",
    token,
    body: { title: "edit a deleted task" },
  });
  assertEquals(put.status, 404);
  const again = await jsonRequest(app, `/api/tasks/${task.id}`, {
    method: "DELETE",
    token,
  });
  assertEquals(again.status, 404);

  // Still in the table, with the time it was deleted.
  const [row] = await db.db.select().from(tasks).where(eq(tasks.id, task.id));
  assert(typeof row.deletedAt === "number" && row.deletedAt > 0);
});

Deno.test("Bonus 2: restore brings a task back, and is 404 when there is nothing to restore", async () => {
  const app = await freshApp();
  const alice = await registerAndLogin(app, "alice@example.com");
  const bob = await registerAndLogin(app, "bob@example.com");
  const task = await createTask(app, alice.token, { title: "restore me" });

  // not deleted yet -> nothing to restore
  const early = await jsonRequest(app, `/api/tasks/${task.id}/restore`, {
    method: "POST",
    token: alice.token,
  });
  assertEquals(early.status, 404);

  await jsonRequest(app, `/api/tasks/${task.id}`, {
    method: "DELETE",
    token: alice.token,
  });

  // Bob cannot restore Alice's task
  const bobTry = await jsonRequest(app, `/api/tasks/${task.id}/restore`, {
    method: "POST",
    token: bob.token,
  });
  assertEquals(bobTry.status, 404);

  const restored = await jsonRequest(app, `/api/tasks/${task.id}/restore`, {
    method: "POST",
    token: alice.token,
  });
  assertEquals(restored.status, 200);
  const body = await restored.json();
  assertEquals(body.title, "restore me");
  assertEquals(body.deletedAt, null);

  const list = await (await jsonRequest(app, "/api/tasks", { token: alice.token }))
    .json();
  assertEquals(list.total, 1);
});

Deno.test("Bonus 2: register creates the user and a welcome task together", async () => {
  const app = await freshApp({ welcomeTask: true });
  const { token } = await registerAndLogin(app, "new@example.com");
  const list = await (await jsonRequest(app, "/api/tasks", { token })).json();
  assertEquals(list.total, 1);
  assertEquals(list.items[0].title, WELCOME_TITLE);
});

Deno.test("Bonus 2: if the welcome task fails, the user is rolled back too", async () => {
  const { app, db } = await freshSetup({ welcomeTask: true });
  // Break the second insert of the transaction: there is no tasks table any more.
  await db.client.execute("DROP TABLE tasks");

  const realError = console.error;
  console.error = () => {};
  try {
    const res = await jsonRequest(app, "/auth/register", {
      method: "POST",
      body: { email: "rollback@example.com", password: "secret123" },
    });
    assertEquals(res.status, 500);
  } finally {
    console.error = realError;
  }

  // The user insert ran first, but the transaction undid it.
  const [{ n }] = await db.db.select({ n: count() }).from(users);
  assertEquals(n, 0);
});

// ---------- Bonus 3: Joins and the N+1 problem ----------

Deno.test("Bonus 3: /api/me/summary counts my live tasks per status", async () => {
  const app = await freshApp();
  const me = await registerAndLogin(app, "me@example.com");
  const other = await registerAndLogin(app, "other@example.com");
  await createTask(app, me.token, { title: "a" });
  await createTask(app, me.token, { title: "b", status: "in-progress" });
  await createTask(app, me.token, { title: "c", status: "done" });
  const gone = await createTask(app, me.token, { title: "d", status: "done" });
  await jsonRequest(app, `/api/tasks/${gone.id}`, { method: "DELETE", token: me.token });
  await createTask(app, other.token, { title: "not mine", status: "done" });

  const res = await jsonRequest(app, "/api/me/summary", { token: me.token });
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { "todo": 1, "in-progress": 1, "done": 1, total: 3 });

  assertEquals((await jsonRequest(app, "/api/me/summary")).status, 401);
});

Deno.test("Bonus 3: the naive summary sends 1 + N queries, the grouped one sends 1", async () => {
  const queries: string[] = [];
  const { app, db } = await freshSetup({}, { onQuery: (sql) => queries.push(sql) });
  const { token, id: userId } = await registerAndLogin(app, "n1@example.com");
  for (let i = 0; i < 12; i++) {
    await createTask(app, token, { title: `t${i}`, status: i % 2 ? "done" : "todo" });
  }

  queries.length = 0;
  const naive = await summaryNaive(db, userId);
  const naiveCount = queries.length;

  queries.length = 0;
  const grouped = await summaryGrouped(db, userId);
  const groupedCount = queries.length;

  assertEquals(naive, grouped); // same answer...
  assertEquals(grouped, { "todo": 6, "in-progress": 0, "done": 6, total: 12 });
  assertEquals(naiveCount, 1 + 12); // ...but 13 queries
  assertEquals(groupedCount, 1); // ...against 1
  assertMatch(queries[0], /group by/i);
});

// ---------- Bonus 4: Indexes and EXPLAIN ----------

Deno.test("Bonus 4: migrate creates the index and the list query uses it", async () => {
  const { db } = await freshSetup();
  const indexes = await db.client.execute("PRAGMA index_list(tasks)");
  assert(indexes.rows.some((r) => r.name === "idx_tasks_user_status"));

  const plan = await db.client.execute(
    "EXPLAIN QUERY PLAN SELECT * FROM tasks WHERE user_id = 1 AND status = 'done'",
  );
  const detail = plan.rows.map((r) => String(r.detail)).join(" ");
  assertMatch(detail, /USING INDEX idx_tasks_user_status/);
});

// ---------- Bonus 5: Seed data ----------

Deno.test("Bonus 5: seed fills an empty database and does nothing the second time", async () => {
  const { app, db } = await freshSetup();

  assertEquals(await seed(db), { users: 2, tasks: 20 });
  assertEquals(await seed(db), { users: 0, tasks: 0 }); // safe to run twice

  const [{ n }] = await db.db.select({ n: count() }).from(tasks);
  assertEquals(n, 20);

  // The demo user can log in with the documented password.
  const login = await jsonRequest(app, "/auth/login", {
    method: "POST",
    body: { email: DEMO_EMAILS[0], password: DEMO_PASSWORD },
  });
  assertEquals(login.status, 200);
  const { token } = await login.json();
  const list = await (await jsonRequest(app, "/api/tasks", { token })).json();
  assertEquals(list.total, 10);
});
