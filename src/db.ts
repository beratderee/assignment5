// Berat Dere - 2023502168
import { drizzle } from "drizzle-orm/libsql";
import { migrate as runMigrations } from "drizzle-orm/libsql/migrator";
import { createClient } from "@libsql/client";
import * as schema from "./schema.ts";

export type Db = ReturnType<typeof createDb>;

export type DbOptions = {
  /** Bonus 3: called with every SQL statement Drizzle sends, to count queries. */
  onQuery?: (sql: string) => void;
  /** Bonus 19: the token of a hosted libSQL database (Turso). Not needed for a file. */
  authToken?: string;
};

/** Open a database. Tests pass "file::memory:" or a temporary file. */
export function createDb(url: string, options: DbOptions = {}) {
  const client = createClient({ url, authToken: options.authToken });
  const onQuery = options.onQuery;
  const db = drizzle(client, {
    schema,
    logger: onQuery ? { logQuery: (query) => onQuery(query) } : false,
  });
  return { db, client };
}

/**
 * Bonus 19: true for a SQLite file on this machine, false for a hosted libSQL database
 * (libsql:// or https://, for example Turso). The PRAGMAs below only make sense for a
 * local file: a hosted database manages its own journal, locking and settings.
 */
export function isLocalFile(client: Db["client"]) {
  return client.protocol === "file";
}

/** Bonus 1: the SQL files that `deno task db:generate` writes from schema.ts. */
export const MIGRATIONS_FOLDER = "./drizzle";

/**
 * Bonus 1: bring the database up to date by running the migration files in
 * ./drizzle that have not run yet. Drizzle remembers which ones ran in its own table
 * `__drizzle_migrations`, so this is safe to call at every start.
 * (Before Bonus 1 this function held hand-written CREATE TABLE statements.)
 */
export async function migrate({ db, client }: Db) {
  if (isLocalFile(client)) await client.execute("PRAGMA foreign_keys = ON;");
  await refuseOldDatabase(client);
  await runMigrations(db, { migrationsFolder: MIGRATIONS_FOLDER });
}

/**
 * A tasks.db made by the old hand-written migrate() already has the tables but no
 * record of migrations, so the first migration would fail with
 * "table `tasks` already exists". Say clearly what to do instead.
 */
async function refuseOldDatabase(client: Db["client"]) {
  const tables = await client.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('tasks', '__drizzle_migrations')",
  );
  const names = tables.rows.map((r) => String(r.name));
  if (!names.includes("tasks")) return; // a new database
  const ran = names.includes("__drizzle_migrations")
    ? (await client.execute("SELECT count(*) AS n FROM __drizzle_migrations")).rows[0].n
    : 0;
  if (Number(ran) === 0) {
    throw new Error(
      "This database was created before the migration files (Bonus 1). " +
        "Move or delete it (for example tasks.db) and start again: a new one is created.",
    );
  }
}
