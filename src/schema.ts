// Berat Dere - 2023502168
import { check, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

// Bonus 9: every user has one role.
export const ROLES = ["user", "admin"] as const;
export type Role = (typeof ROLES)[number];

// Worked example: the users table.
export const users = sqliteTable(
  "users",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    email: text("email").notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    role: text("role", { enum: ROLES }).notNull().default("user"),
    // A SQL default runs for every row. A JavaScript Date.now() here would run once.
    createdAt: integer("created_at").notNull().default(sql`(strftime('%s','now'))`),
  },
  // The database itself refuses another role, even if some code skips Zod.
  (t) => [check("users_role_check", sql`${t.role} IN ('user', 'admin')`)],
);

// Bonus 7: the sessions table of the starter is gone. A signed JWT replaces it.

export const TASK_STATUSES = ["todo", "in-progress", "done"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_PRIORITIES = ["low", "medium", "high"] as const;

// Tasks owned by a user.
export const tasks = sqliteTable(
  "tasks",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().references(() => users.id, {
      onDelete: "cascade",
    }),
    title: text("title").notNull(),
    status: text("status", { enum: TASK_STATUSES })
      .notNull()
      .default("todo"),
    priority: text("priority", { enum: TASK_PRIORITIES })
      .notNull()
      .default("medium"),
    description: text("description"),
    createdAt: integer("created_at").notNull().default(sql`(strftime('%s','now'))`),
    // Bonus 2: null while the task is live, the Unix time it was deleted otherwise.
    deletedAt: integer("deleted_at"),
    // Bonus 14: when the task became done (null while it is not done).
    doneAt: integer("done_at"),
    // Bonus 1: the change made with a second migration. Optional, "YYYY-MM-DD".
    dueDate: text("due_date"),
    // Bonus 12: the stored file name (a UUID, never the user's name) and its type.
    attachment: text("attachment"),
    attachmentType: text("attachment_type"),
  },
  (t) => [
    // Bonus 4: the list query filters on user_id and often on status.
    index("idx_tasks_user_status").on(t.userId, t.status),
    // The database itself refuses a bad status or priority, even if some code skips Zod.
    check("tasks_status_check", sql`${t.status} IN ('todo', 'in-progress', 'done')`),
    check("tasks_priority_check", sql`${t.priority} IN ('low', 'medium', 'high')`),
  ],
);

export type Task = typeof tasks.$inferSelect;
