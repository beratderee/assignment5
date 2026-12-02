// Berat Dere - 2023502168
// Tests for Bonus 1 (Drizzle Kit migrations), Bonus 6 (own connection pool) and
// Bonus 19 (a hosted Turso database).
import { assert, assertEquals, assertRejects } from "@std/assert";
import { getTableColumns, getTableName } from "drizzle-orm";
import { createDb, isLocalFile, migrate } from "../src/db.ts";
import { loadConfig } from "../src/config.ts";
import { createDbPool, Pool } from "../src/pool.ts";
import { tasks, users } from "../src/schema.ts";
import { freshSetup, jsonRequest, registerAndLogin } from "./helpers.ts";

// ---------- Bonus 1: Migrations with Drizzle Kit ----------

Deno.test("Bonus 1: two migration files exist, the second one is an ALTER TABLE", async () => {
  const files = [...Deno.readDirSync("./drizzle")]
    .map((f) => f.name)
    .filter((n) => n.endsWith(".sql"))
    .sort();
  assertEquals(files.length, 2);
  assert(files[0].startsWith("0000_") && files[1].startsWith("0001_"));
  const second = await Deno.readTextFile(`./drizzle/${files[1]}`);
  assert(second.includes("ALTER TABLE `tasks` ADD `due_date` text"));
});

Deno.test("Bonus 1: migrate applies both files once and is safe to run again", async () => {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const db = createDb(`file:${file}`);
  await migrate(db);
  await migrate(db); // a second start changes nothing
  const ran = await db.client.execute("SELECT hash FROM __drizzle_migrations");
  assertEquals(ran.rows.length, 2);
  db.client.close();
});

Deno.test("Bonus 1: every column in schema.ts exists in the migrated database", async () => {
  const { db } = await freshSetup();
  for (const table of [users, tasks]) {
    const info = await db.client.execute(`PRAGMA table_info(${getTableName(table)})`);
    const inDb = info.rows.map((r) => String(r.name)).sort();
    const inSchema = Object.values(getTableColumns(table)).map((c) => c.name).sort();
    assertEquals(inDb, inSchema);
  }
  // The CHECK from schema.ts made it into the database too.
  await assertRejects(() =>
    db.client.execute(
      "INSERT INTO users (email, password_hash, role) VALUES ('x', 'y', 'boss')",
    )
  );
});

Deno.test("Bonus 1: the new dueDate field works through the API", async () => {
  const { app } = await freshSetup();
  const { token } = await registerAndLogin(app, "due@example.com");
  const res = await jsonRequest(app, "/api/tasks", {
    method: "POST",
    token,
    body: { title: "hand in", dueDate: "2026-12-04" },
  });
  assertEquals(res.status, 201);
  assertEquals((await res.json()).dueDate, "2026-12-04");

  const bad = await jsonRequest(app, "/api/tasks", {
    method: "POST",
    token,
    body: { title: "hand in", dueDate: "04/12/2026" },
  });
  assertEquals(bad.status, 400);
});

// ---------- Bonus 6: A connection pool (option B, SQLite) ----------

Deno.test("Bonus 6: 20 jobs on a pool of 3 never run more than 3 at once, and all finish", async () => {
  const pool = new Pool(["a", "b", "c"]);
  let running = 0;
  let maxRunning = 0;
  let finished = 0;
  let maxWaiting = 0;

  const job = (i: number) =>
    pool.use(async (conn) => {
      running++;
      maxRunning = Math.max(maxRunning, running);
      maxWaiting = Math.max(maxWaiting, pool.waiting);
      await new Promise((r) => setTimeout(r, 5 + (i % 4) * 3)); // "work"
      assert(["a", "b", "c"].includes(conn));
      running--;
      finished++;
    });

  await Promise.all(Array.from({ length: 20 }, (_, i) => job(i)));
  assertEquals(maxRunning, 3);
  assertEquals(finished, 20);
  assert(maxWaiting > 0); // some jobs really had to wait in the queue
  assertEquals(pool.waiting, 0);
});

Deno.test("Bonus 6: a failing job still gives its connection back", async () => {
  const pool = new Pool([1]);
  await assertRejects(() =>
    pool.use(() => {
      throw new Error("boom");
    })
  );
  // If the item had not been released, this would wait forever.
  assertEquals(await pool.use((n) => Promise.resolve(n)), 1);
});

Deno.test("Bonus 6: 3 real SQLite connections in WAL mode take 20 parallel writes", async () => {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const pool = await createDbPool(`file:${file}`, 3);
  await pool.use((conn) => migrate(conn));
  const [mode] = await pool.use(async (conn) =>
    (await conn.client.execute("PRAGMA journal_mode")).rows
  );
  assertEquals(String(mode.journal_mode), "wal");

  const [u] = await pool.use((conn) =>
    conn.db.insert(users).values({ email: "p@example.com", passwordHash: "x" })
      .returning()
  );
  await Promise.all(
    Array.from(
      { length: 20 },
      (_, i) =>
        pool.use((conn) =>
          conn.db.insert(tasks).values({ userId: u.id, title: `t${i}` })
        ),
    ),
  );
  const rows = await pool.use((conn) => conn.db.select().from(tasks));
  assertEquals(rows.length, 20);

  for (let i = 0; i < pool.size; i++) {
    const conn = await pool.acquire(); // all three are idle again
    conn.client.close();
  }
});

Deno.test("Bonus 6: the app answers 15 parallel requests through a pool of 2", async () => {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const pool = await createDbPool(`file:${file}`, 2);
  const db = await pool.use(async (conn) => {
    await migrate(conn);
    return conn;
  });
  const { createApp } = await import("../src/app.ts");
  const app = createApp(db, { pool, logRequests: false, welcomeTask: false });
  const { token } = await registerAndLogin(app, "pool@example.com");

  const responses = await Promise.all(
    Array.from(
      { length: 15 },
      (_, i) =>
        jsonRequest(app, "/api/tasks", {
          method: "POST",
          token,
          body: { title: `p${i}` },
        }),
    ),
  );
  assert(responses.every((r) => r.status === 201));
  await Promise.all(responses.map((r) => r.body?.cancel()));

  const list = await (await jsonRequest(app, "/api/tasks?limit=100", { token })).json();
  assertEquals(list.total, 15);
  assertEquals(pool.waiting, 0);
});

Deno.test("Bonus 1: a database made before migrations is refused with a clear message", async () => {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const old = createDb(`file:${file}`);
  // what the old hand-written migrate() used to create
  await old.client.execute("CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT)");
  await assertRejects(() => migrate(old), Error, "created before the migration files");
  old.client.close();
});

// ---------- Bonus 19: Deploy with a hosted libSQL database (Turso) ----------

Deno.test("Bonus 19: a Turso URL is treated as hosted, a file as local (no network used)", () => {
  const hosted = createDb("libsql://my-db-example.turso.io", { authToken: "t" });
  const local = createDb("file::memory:");
  assertEquals(isLocalFile(hosted.client), false); // so no PRAGMA is sent to Turso
  assertEquals(isLocalFile(local.client), true);
  hosted.client.close();
  local.client.close();
});

Deno.test("Bonus 19: the database token comes only from the environment", () => {
  const withToken = loadConfig({
    DATABASE_URL: "libsql://my-db-example.turso.io",
    DATABASE_AUTH_TOKEN: "secret-token",
  });
  assertEquals(withToken.DATABASE_AUTH_TOKEN, "secret-token");
  assertEquals(loadConfig({}).DATABASE_AUTH_TOKEN, undefined); // a local file needs none
});
