// Berat Dere - 2023502168
// Bonus 14: delete tasks that were finished more than `days` days ago.
import { and, eq, lt } from "drizzle-orm";
import type { Db } from "./db.ts";
import { tasks } from "./schema.ts";

export type PurgeResult = {
  removed: number;
  /** what the caller still has to clean up: cache entries and attachment files */
  rows: { id: number; userId: number; attachment: string | null }[];
};

/**
 * Hard-delete every task that has been `done` since before (now - days).
 * `doneAt` is set when a task becomes done, so "done 30 days ago" really means that,
 * not "created 30 days ago". Running it twice in a row removes nothing the second time.
 */
export async function purgeOldDone(
  { db }: Db,
  days: number,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<PurgeResult> {
  const cutoff = nowSeconds - days * 24 * 60 * 60;
  const rows = await db
    .delete(tasks)
    .where(and(eq(tasks.status, "done"), lt(tasks.doneAt, cutoff)))
    .returning({ id: tasks.id, userId: tasks.userId, attachment: tasks.attachment });
  return { removed: rows.length, rows };
}
