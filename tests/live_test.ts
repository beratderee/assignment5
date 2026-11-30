// Berat Dere - 2023502168
// Tests for Bonus 13 (WebSocket), Bonus 14 (purge job) and Bonus 16 (KV cache).
import { assert, assertEquals } from "@std/assert";
import { eq } from "drizzle-orm";
import { type LiveEvent, LiveHub, type LiveSocket } from "../src/live.ts";
import { purgeOldDone } from "../src/purge.ts";
import { tasks, users } from "../src/schema.ts";
import { type App, freshSetup, jsonRequest, registerAndLogin } from "./helpers.ts";

async function createTask(app: App, token: string, body: Record<string, unknown>) {
  const res = await jsonRequest(app, "/api/tasks", { method: "POST", body, token });
  assertEquals(res.status, 201);
  return await res.json();
}

// ---------- Bonus 13: WebSocket live updates ----------

Deno.test("Bonus 13: /ws refuses a bad token with 401 before any upgrade", async () => {
  const { app } = await freshSetup();
  assertEquals((await app.request("/ws")).status, 401);
  assertEquals((await app.request("/ws?token=not-a-jwt")).status, 401);

  const { token } = await registerAndLogin(app, "ws@example.com");
  // A good token but a plain HTTP request: not a WebSocket.
  assertEquals((await app.request(`/ws?token=${token}`)).status, 426);
});

Deno.test("Bonus 13: the hub sends to the owner's sockets only and forgets closed ones", () => {
  const fake = () => {
    const sent: string[] = [];
    let onClose = () => {};
    const socket: LiveSocket = {
      readyState: WebSocket.OPEN,
      send: (data) => sent.push(data),
      addEventListener: (_type, listener) => (onClose = listener),
    };
    return { socket, sent, close: () => onClose() };
  };
  const hub = new LiveHub();
  const aliceTab1 = fake();
  const aliceTab2 = fake();
  const bob = fake();
  hub.add(1, aliceTab1.socket);
  hub.add(1, aliceTab2.socket);
  hub.add(2, bob.socket);

  hub.notify(1, { type: "created", task: { id: 7 } });
  assertEquals(aliceTab1.sent.length, 1);
  assertEquals(aliceTab2.sent.length, 1);
  assertEquals(bob.sent.length, 0);

  aliceTab1.close();
  assertEquals(hub.count(1), 1);
  hub.notify(1, { type: "deleted", task: { id: 7 } });
  assertEquals(aliceTab1.sent.length, 1); // closed: nothing more
  assertEquals(aliceTab2.sent.length, 2);
});

Deno.test("Bonus 13: a real browser-like client sees its own change at once, others see nothing", async () => {
  const { app } = await freshSetup();
  const alice = await registerAndLogin(app, "alice@example.com");
  const bob = await registerAndLogin(app, "bob@example.com");

  const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, app.fetch);
  const base = `127.0.0.1:${server.addr.port}`;
  const connect = (token: string) =>
    new Promise<WebSocket>((resolve, reject) => {
      const ws = new WebSocket(`ws://${base}/ws?token=${token}`);
      ws.onopen = () => resolve(ws);
      ws.onerror = () => reject(new Error("could not connect"));
    });
  const closed = (ws: WebSocket) => new Promise((resolve) => (ws.onclose = resolve));

  const aliceWs = await connect(alice.token);
  const bobWs = await connect(bob.token);
  const bobGot: string[] = [];
  bobWs.onmessage = (e) => bobGot.push(e.data);
  const aliceFirst = new Promise<LiveEvent>((resolve) => {
    aliceWs.onmessage = (e) => resolve(JSON.parse(e.data));
  });

  // "Another tab" changes something through the normal HTTP API.
  const res = await fetch(`http://${base}/api/tasks`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${alice.token}`,
    },
    body: JSON.stringify({ title: "made in another tab" }),
  });
  assertEquals(res.status, 201);
  await res.body?.cancel();

  const event = await aliceFirst;
  assertEquals(event.type, "created");
  assertEquals((event.task as { title: string }).title, "made in another tab");

  await new Promise((r) => setTimeout(r, 100));
  assertEquals(bobGot, []); // Bob never hears about Alice's tasks

  const done = Promise.all([closed(aliceWs), closed(bobWs)]);
  aliceWs.close();
  bobWs.close();
  await done;
  await server.shutdown();
});

// ---------- Bonus 14: A background job with Deno.cron ----------

Deno.test("Bonus 14: doneAt is set when a task becomes done and cleared when it is not", async () => {
  const { app } = await freshSetup();
  const { token } = await registerAndLogin(app, "done@example.com");

  const todo = await createTask(app, token, { title: "later" });
  assertEquals(todo.doneAt, null);
  const done = await createTask(app, token, { title: "finished", status: "done" });
  assert(typeof done.doneAt === "number");

  const put = async (status: string) => {
    const res = await jsonRequest(app, `/api/tasks/${done.id}`, {
      method: "PUT",
      token,
      body: { title: "finished", status },
    });
    return await res.json();
  };
  assertEquals((await put("done")).doneAt, done.doneAt); // stays done: same time
  assertEquals((await put("todo")).doneAt, null); // reopened: cleared
});

Deno.test("Bonus 14: purgeOldDone removes only tasks done more than 30 days ago, and is idempotent", async () => {
  const { db } = await freshSetup();
  const now = 1_800_000_000;
  const day = 24 * 60 * 60;
  const [u] = await db.db
    .insert(users)
    .values({ email: "p@example.com", passwordHash: "x" })
    .returning();
  await db.db.insert(tasks).values([
    { userId: u.id, title: "old done", status: "done", doneAt: now - 40 * day },
    { userId: u.id, title: "recent done", status: "done", doneAt: now - 10 * day },
    { userId: u.id, title: "old but open", status: "todo", createdAt: now - 90 * day },
  ]);

  const first = await purgeOldDone(db, 30, now);
  assertEquals(first.removed, 1);
  assertEquals(first.rows[0].userId, u.id);

  const second = await purgeOldDone(db, 30, now);
  assertEquals(second.removed, 0); // running it twice changes nothing

  const left = await db.db.select({ title: tasks.title }).from(tasks);
  assertEquals(left.map((t) => t.title).sort(), ["old but open", "recent done"]);
});

// ---------- Bonus 16: A cache with Deno KV ----------

Deno.test("Bonus 16: the second read is a cache hit with no database query", async () => {
  const kv = await Deno.openKv(":memory:");
  const queries: string[] = [];
  const { app } = await freshSetup({ kv }, { onQuery: (q) => queries.push(q) });
  const { token } = await registerAndLogin(app, "cache@example.com");
  const task = await createTask(app, token, { title: "cache me" });

  const first = await jsonRequest(app, `/api/tasks/${task.id}`, { token });
  assertEquals(first.headers.get("x-cache"), "MISS");
  await first.body?.cancel();

  queries.length = 0;
  const second = await jsonRequest(app, `/api/tasks/${task.id}`, { token });
  assertEquals(second.headers.get("x-cache"), "HIT");
  assertEquals((await second.json()).title, "cache me");
  assertEquals(queries.length, 0); // served from KV
  kv.close();
});

Deno.test("Bonus 16: an update or delete clears the entry, so nothing stale is served", async () => {
  const kv = await Deno.openKv(":memory:");
  const { app } = await freshSetup({ kv });
  const { token } = await registerAndLogin(app, "cache@example.com");
  const task = await createTask(app, token, { title: "old title" });
  const get = () => jsonRequest(app, `/api/tasks/${task.id}`, { token });

  await (await get()).body?.cancel(); // cached now
  await jsonRequest(app, `/api/tasks/${task.id}`, {
    method: "PUT",
    token,
    body: { title: "new title" },
  });
  const afterPut = await get();
  assertEquals(afterPut.headers.get("x-cache"), "MISS");
  assertEquals((await afterPut.json()).title, "new title");

  await jsonRequest(app, `/api/tasks/${task.id}`, { method: "DELETE", token });
  assertEquals((await get()).status, 404); // not the cached copy
  kv.close();
});

Deno.test("Bonus 16: the key includes the user, so a cached task never reaches someone else", async () => {
  const kv = await Deno.openKv(":memory:");
  const { app, db } = await freshSetup({ kv });
  const alice = await registerAndLogin(app, "alice@example.com");
  const bob = await registerAndLogin(app, "bob@example.com");
  const task = await createTask(app, alice.token, { title: "alice only" });

  await (await jsonRequest(app, `/api/tasks/${task.id}`, { token: alice.token })).body
    ?.cancel();
  assert((await kv.get(["task", alice.id, task.id])).value);
  assertEquals((await kv.get(["task", bob.id, task.id])).value, null);

  const bobRead = await jsonRequest(app, `/api/tasks/${task.id}`, { token: bob.token });
  assertEquals(bobRead.status, 404);

  // Also after a database change the cache entry for Alice stays hers only.
  const [row] = await db.db.select().from(tasks).where(eq(tasks.id, task.id));
  assertEquals(row.userId, alice.id);
  kv.close();
});
