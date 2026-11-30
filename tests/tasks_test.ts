// Berat Dere - 2023502168
// Tests for the task routes: CRUD, ownership, validation and pagination (R4-R7).
import { assert, assertEquals } from "@std/assert";
import { type App, freshApp, jsonRequest, registerAndLogin } from "./helpers.ts";

/** Create a task for a user and return its JSON body. */
async function createTask(app: App, token: string, body: Record<string, unknown>) {
  const res = await jsonRequest(app, "/api/tasks", { method: "POST", body, token });
  assertEquals(res.status, 201);
  return await res.json();
}

Deno.test("create a task uses the defaults, and the list shows it", async () => {
  const app = await freshApp();
  const { token, id: userId } = await registerAndLogin(app, "a@example.com");

  const task = await createTask(app, token, { title: "Buy milk" });
  assertEquals(task.title, "Buy milk");
  assertEquals(task.status, "todo");
  assertEquals(task.priority, "medium");
  assertEquals(task.userId, userId);
  assert(typeof task.createdAt === "number");

  const list = await jsonRequest(app, "/api/tasks", { token });
  assertEquals(list.status, 200);
  const body = await list.json();
  assertEquals(body.total, 1);
  assertEquals(body.page, 1);
  assertEquals(body.limit, 20);
  assertEquals(body.items[0].id, task.id);
});

Deno.test("read, update with PUT, then delete one task", async () => {
  const app = await freshApp();
  const { token } = await registerAndLogin(app, "a@example.com");
  const task = await createTask(app, token, {
    title: "Write README",
    priority: "high",
    description: "design, curl, own log",
  });

  const read = await jsonRequest(app, `/api/tasks/${task.id}`, { token });
  assertEquals(read.status, 200);
  assertEquals((await read.json()).description, "design, curl, own log");

  const put = await jsonRequest(app, `/api/tasks/${task.id}`, {
    method: "PUT",
    token,
    body: { title: "Write README.md", status: "done", priority: "low" },
  });
  assertEquals(put.status, 200);
  const updated = await put.json();
  assertEquals(updated.title, "Write README.md");
  assertEquals(updated.status, "done");
  assertEquals(updated.priority, "low");
  assertEquals(updated.description, null); // PUT replaces the whole task

  const del = await jsonRequest(app, `/api/tasks/${task.id}`, {
    method: "DELETE",
    token,
  });
  assertEquals(del.status, 200);
  assertEquals(await del.json(), { ok: true });

  const gone = await jsonRequest(app, `/api/tasks/${task.id}`, { token });
  assertEquals(gone.status, 404);
  assertEquals((await gone.json()).error, "not found");
});

Deno.test("another user's task is 404 for read, update and delete", async () => {
  const app = await freshApp();
  const alice = await registerAndLogin(app, "alice@example.com");
  const bob = await registerAndLogin(app, "bob@example.com");
  const secret = await createTask(app, alice.token, { title: "Alice only" });

  const read = await jsonRequest(app, `/api/tasks/${secret.id}`, { token: bob.token });
  assertEquals(read.status, 404);

  const put = await jsonRequest(app, `/api/tasks/${secret.id}`, {
    method: "PUT",
    token: bob.token,
    body: { title: "Hacked by Bob" },
  });
  assertEquals(put.status, 404);

  const del = await jsonRequest(app, `/api/tasks/${secret.id}`, {
    method: "DELETE",
    token: bob.token,
  });
  assertEquals(del.status, 404);

  // Bob's list is empty, with and without a filter.
  for (const path of ["/api/tasks", "/api/tasks?status=todo"]) {
    const list = await (await jsonRequest(app, path, { token: bob.token })).json();
    assertEquals(list.total, 0);
    assertEquals(list.items, []);
  }

  // Alice's task is untouched.
  const mine = await jsonRequest(app, `/api/tasks/${secret.id}`, { token: alice.token });
  assertEquals((await mine.json()).title, "Alice only");
});

Deno.test("an invalid status is 400 in the body and in the query", async () => {
  const app = await freshApp();
  const { token } = await registerAndLogin(app, "a@example.com");

  const create = await jsonRequest(app, "/api/tasks", {
    method: "POST",
    token,
    body: { title: "Bad status", status: "finished" },
  });
  assertEquals(create.status, 400);
  const json = await create.json();
  assertEquals(json.error, "validation failed");
  assertEquals(json.issues[0].path, ["status"]);

  const list = await jsonRequest(app, "/api/tasks?status=finished", { token });
  assertEquals(list.status, 400);
  assertEquals((await list.json()).error, "validation failed");
});

Deno.test("a bad task body is 400: empty title, title over 100, bad priority", async () => {
  const app = await freshApp();
  const { token } = await registerAndLogin(app, "a@example.com");
  const bad = [
    {},
    { title: "" },
    { title: "x".repeat(101) },
    { title: "ok", priority: "urgent" },
  ];
  for (const body of bad) {
    const res = await jsonRequest(app, "/api/tasks", { method: "POST", token, body });
    assertEquals(res.status, 400);
    assertEquals((await res.json()).error, "validation failed");
  }
});

Deno.test("pagination: 3 tasks, page 2 with limit 2 holds the third", async () => {
  const app = await freshApp();
  const { token } = await registerAndLogin(app, "a@example.com");
  const created = [];
  for (const title of ["first", "second", "third"]) {
    created.push(await createTask(app, token, { title }));
  }

  const res = await jsonRequest(app, "/api/tasks?page=2&limit=2", { token });
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.page, 2);
  assertEquals(body.limit, 2);
  assertEquals(body.total, 3);
  assertEquals(body.items.length, 1);
  assertEquals(body.items[0].id, created[2].id);
});

Deno.test("filter by status counts only matching tasks", async () => {
  const app = await freshApp();
  const { token } = await registerAndLogin(app, "a@example.com");
  await createTask(app, token, { title: "one", status: "done" });
  await createTask(app, token, { title: "two", status: "done" });
  await createTask(app, token, { title: "three" });

  const res = await jsonRequest(app, "/api/tasks?status=done", { token });
  const body = await res.json();
  assertEquals(body.total, 2);
  assert(body.items.every((t: { status: string }) => t.status === "done"));
});

Deno.test("bad page, limit and id values are 400, not a crash", async () => {
  const app = await freshApp();
  const { token } = await registerAndLogin(app, "a@example.com");
  for (const query of ["page=abc", "page=0", "limit=0", "limit=1000", "limit=2.5"]) {
    const res = await jsonRequest(app, `/api/tasks?${query}`, { token });
    assertEquals(res.status, 400, query);
  }
  const badId = await jsonRequest(app, "/api/tasks/abc", { token });
  assertEquals(badId.status, 400);
});

Deno.test("an unknown route answers 404 in the shared error shape", async () => {
  const app = await freshApp();
  const res = await app.request("/does-not-exist");
  assertEquals(res.status, 404);
  const body = await res.json();
  assertEquals(body.error, "not found");
  assertEquals(body.requestId, res.headers.get("x-request-id")); // Bonus 10
});
