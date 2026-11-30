// Berat Dere - 2023502168
// Bonus 5: fill a database with two demo users and their tasks. Safe to run twice.
import { count, eq, inArray } from "drizzle-orm";
import { hashPassword } from "./auth.ts";
import type { Db } from "./db.ts";
import { tasks, users } from "./schema.ts";

export const DEMO_PASSWORD = "demo-password";
export const DEMO_EMAILS = ["demo1@example.com", "demo2@example.com"];

const DEMO_TASKS: Array<{
  title: string;
  status: "todo" | "in-progress" | "done";
  priority: "low" | "medium" | "high";
}> = [
  { title: "Read the assignment", status: "done", priority: "high" },
  { title: "Run the starter", status: "done", priority: "medium" },
  { title: "Write the tasks table", status: "done", priority: "high" },
  { title: "Register and login", status: "in-progress", priority: "high" },
  { title: "Auth middleware", status: "in-progress", priority: "medium" },
  { title: "Task routes", status: "todo", priority: "high" },
  { title: "Pagination", status: "todo", priority: "low" },
  { title: "Ten tests", status: "todo", priority: "medium" },
  { title: "README with curl output", status: "todo", priority: "medium" },
  { title: "Pick a bonus", status: "todo", priority: "low" },
];

/** Returns how many users and tasks were really added (0 and 0 on a second run). */
export async function seed({ db }: Db): Promise<{ users: number; tasks: number }> {
  const passwordHash = await hashPassword(DEMO_PASSWORD);

  // An existing email is skipped instead of failing (UNIQUE on email).
  const inserted = await db
    .insert(users)
    .values(DEMO_EMAILS.map((email) => ({ email, passwordHash })))
    .onConflictDoNothing()
    .returning({ id: users.id });

  const demoUsers = await db
    .select({ id: users.id })
    .from(users)
    .where(inArray(users.email, DEMO_EMAILS));

  let addedTasks = 0;
  for (const user of demoUsers) {
    // A user who already has tasks keeps them: no duplicates on a second run.
    const [{ n }] = await db
      .select({ n: count() })
      .from(tasks)
      .where(eq(tasks.userId, user.id));
    if (n > 0) continue;

    await db.insert(tasks).values(DEMO_TASKS.map((t) => ({ ...t, userId: user.id })));
    addedTasks += DEMO_TASKS.length;
  }

  return { users: inserted.length, tasks: addedTasks };
}
