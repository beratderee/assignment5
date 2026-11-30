// Berat Dere - 2023502168
// Bonus 4: show what the index on tasks(user_id, status) changes.
// deno task explain  -> builds a temporary database with 20 users and 20,000 tasks,
// prints the query plan and the time of the same query without and with the index.
import { createDb, migrate } from "../src/db.ts";
import { tasks, users } from "../src/schema.ts";

const USERS = 20;
const TASKS_PER_USER = 1_000;
const BATCH = 500;
const RUNS = 200;
const STATUSES = ["todo", "in-progress", "done"] as const;

const file = await Deno.makeTempFile({ suffix: ".db" });
const db = createDb(`file:${file}`);
await migrate(db);
// migrate() creates the index; drop it to measure the "before".
await db.client.execute("DROP INDEX IF EXISTS idx_tasks_user_status");

for (let u = 1; u <= USERS; u++) {
  await db.db.insert(users).values({ email: `user${u}@example.com`, passwordHash: "x" });
}
const rows = [];
for (let u = 1; u <= USERS; u++) {
  for (let i = 0; i < TASKS_PER_USER; i++) {
    rows.push({ userId: u, title: `task ${i}`, status: STATUSES[i % 3] });
  }
}
for (let i = 0; i < rows.length; i += BATCH) {
  await db.db.insert(tasks).values(rows.slice(i, i + BATCH));
}

const QUERY = "SELECT * FROM tasks WHERE user_id = ? AND status = ?";
// Same filter, but only a number comes back: this shows the cost of finding the rows
// without the cost of sending 333 rows back to JavaScript.
const COUNT_QUERY = "SELECT count(*) FROM tasks WHERE user_id = ? AND status = ?";
const ARGS = [7, "done"];

async function plan(): Promise<string> {
  const res = await db.client.execute({ sql: `EXPLAIN QUERY PLAN ${QUERY}`, args: ARGS });
  return res.rows.map((r) => String(r.detail)).join("; ");
}

async function averageMs(sql: string): Promise<number> {
  await db.client.execute({ sql, args: ARGS }); // warm up
  const start = performance.now();
  for (let i = 0; i < RUNS; i++) {
    await db.client.execute({ sql, args: ARGS });
  }
  return (performance.now() - start) / RUNS;
}

async function report(label: string) {
  console.log(`${label} plan:   ${await plan()}`);
  console.log(`${label} SELECT: ${(await averageMs(QUERY)).toFixed(3)} ms per query`);
  console.log(
    `${label} COUNT:  ${(await averageMs(COUNT_QUERY)).toFixed(3)} ms per query`,
  );
}

const [{ n }] = (await db.client.execute("SELECT count(*) AS n FROM tasks")).rows;
const matches = (await db.client.execute({ sql: QUERY, args: ARGS })).rows.length;
console.log(`rows in tasks: ${n}, rows matching user_id=7 AND status='done': ${matches}`);
console.log(`query: ${QUERY}   (average of ${RUNS} runs)\n`);

await report("before");
console.log();

await db.client.execute(
  "CREATE INDEX idx_tasks_user_status ON tasks(user_id, status)",
);

await report("after ");

db.client.close();
await Deno.remove(file);
