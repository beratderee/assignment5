// Berat Dere - 2023502168
// Bonus 3: the number of tasks per status for one user, written two ways.
import { and, count, eq, isNull } from "drizzle-orm";
import type { Db } from "./db.ts";
import { TASK_STATUSES, tasks, type TaskStatus } from "./schema.ts";

export type Summary = Record<TaskStatus, number> & { total: number };

/** Live (not soft-deleted) tasks of one user. */
const liveTasksOf = (userId: number) =>
  and(eq(tasks.userId, userId), isNull(tasks.deletedAt));

function emptySummary(): Summary {
  return { "todo": 0, "in-progress": 0, "done": 0, total: 0 };
}

/**
 * The naive version (N+1): one query for the user's task ids, then one more query
 * per task to read its status. 50 tasks = 51 queries; the count grows with the data.
 * Kept only to show the problem; the route uses summaryGrouped.
 */
export async function summaryNaive({ db }: Db, userId: number): Promise<Summary> {
  const summary = emptySummary();
  const ids = await db.select({ id: tasks.id }).from(tasks).where(liveTasksOf(userId));
  for (const { id } of ids) {
    const [row] = await db
      .select({ status: tasks.status })
      .from(tasks)
      .where(eq(tasks.id, id));
    summary[row.status]++;
    summary.total++;
  }
  return summary;
}

/**
 * The good version: one GROUP BY query, whatever the number of tasks.
 * The database counts; only at most three rows (one per status) come back.
 */
export async function summaryGrouped({ db }: Db, userId: number): Promise<Summary> {
  const rows = await db
    .select({ status: tasks.status, n: count() })
    .from(tasks)
    .where(liveTasksOf(userId))
    .groupBy(tasks.status);

  const summary = emptySummary();
  for (const { status, n } of rows) {
    if ((TASK_STATUSES as readonly string[]).includes(status)) {
      summary[status] = n;
      summary.total += n;
    }
  }
  return summary;
}
