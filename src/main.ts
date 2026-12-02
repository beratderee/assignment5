// Berat Dere - 2023502168
import { createApp } from "./app.ts";
import { type Config, loadConfig } from "./config.ts";
import { migrate } from "./db.ts";
import { LiveHub } from "./live.ts";
import { createDbPool } from "./pool.ts";
import { purgeOldDone } from "./purge.ts";

// Bonus 11: every setting is read and checked once, here. A wrong value stops the
// server at start-up with a clear message instead of failing later on a request.
let config: Config;
try {
  config = loadConfig(Deno.env.toObject());
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  Deno.exit(1);
}

// Bonus 6: POOL_SIZE connections to the same SQLite file (WAL + busy_timeout).
// Bonus 19: on Deno Deploy DATABASE_URL is a Turso libsql:// URL with its token.
const pool = await createDbPool(config.DATABASE_URL, config.POOL_SIZE, {
  authToken: config.DATABASE_AUTH_TOKEN,
});
// Bonus 1: run the migration files once, on one connection, before serving.
const db = await pool.use(async (conn) => {
  await migrate(conn);
  return conn;
});

// Bonus 16: the cache store. Bonus 13: the open WebSockets, shared with the cron job.
const kv = await Deno.openKv(config.KV_PATH);
const liveHub = new LiveHub();

console.log(JSON.stringify({
  msg: "starting",
  env: config.APP_ENV,
  port: config.PORT,
  poolSize: pool.size,
}));
const app = createApp(db, {
  jwtSecret: config.JWT_SECRET,
  adminEmail: config.ADMIN_EMAIL,
  uploadDir: config.UPLOAD_DIR,
  kv,
  liveHub,
  pool,
});
Deno.serve({ port: config.PORT }, app.fetch);

// Bonus 14: every night at 03:00 (PURGE_CRON) delete tasks done more than 30 days ago.
Deno.cron("purge old done tasks", config.PURGE_CRON, async () => {
  const { removed, rows } = await pool.use((conn) =>
    purgeOldDone(conn, config.PURGE_DAYS)
  );
  for (const row of rows) {
    await kv.delete(["task", row.userId, row.id]); // no stale cache entry
    if (row.attachment) {
      await Deno.remove(`${config.UPLOAD_DIR}/${row.attachment}`).catch(() => {});
    }
  }
  console.log(JSON.stringify({
    time: new Date().toISOString(),
    job: "purge",
    days: config.PURGE_DAYS,
    removed,
  }));
});
