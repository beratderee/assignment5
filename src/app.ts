// Berat Dere - 2023502168
import { OpenAPIHono } from "@hono/zod-openapi";
import { swaggerUI } from "@hono/swagger-ui";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { and, asc, count, eq, isNotNull, isNull, sql } from "drizzle-orm";
import {
  type AuthEnv,
  checkPassword,
  hashPassword,
  requireAuth,
  signToken,
  verifyToken,
} from "./auth.ts";
import type { Db } from "./db.ts";
import { Pool } from "./pool.ts";
import { type LiveEvent, LiveHub } from "./live.ts";
import { LoginLimiter } from "./rate_limit.ts";
import { requestLog } from "./request_log.ts";
import * as r from "./routes.ts";
import { type Task, tasks, users } from "./schema.ts";
import { summaryGrouped } from "./summary.ts";

export type AppOptions = {
  /** Print one JSON log line per request (off in tests to keep the output clean). */
  logRequests?: boolean;
  /** The login rate limiter; tests pass one with a fake clock. */
  loginLimiter?: LoginLimiter;
  /** Bonus 2: create a welcome task on register (off in the required-part tests). */
  welcomeTask?: boolean;
  /** Bonus 7: the secret that signs and checks the JWTs. */
  jwtSecret?: string;
  /** Bonus 9: the account registered with this email gets the admin role. */
  adminEmail?: string;
  /** Bonus 12: the folder for uploaded attachments. */
  uploadDir?: string;
  /** Bonus 13: the open WebSockets; main.ts and tests can share one. */
  liveHub?: LiveHub;
  /** Bonus 16: a Deno KV store for the task cache. Without it nothing is cached. */
  kv?: Deno.Kv;
  /** Bonus 6: the connections to borrow from. Without it the one `db` is a pool of 1. */
  pool?: Pool<Db>;
};

/** Bonus 16: how long one task stays in the cache. */
export const CACHE_MS = 60_000;

export const WELCOME_TITLE = "Welcome! Add your first real task";

// A real bcrypt hash of a throwaway password. Login checks against it when the email
// is unknown, so an unknown email takes as long as a wrong password.
const dummyHash = hashPassword("not-a-real-account-password");

function isUniqueEmailError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  // Drizzle wraps the libSQL error, so look at the cause too.
  const cause = (err as { cause?: unknown }).cause;
  const text = `${err.message} ${cause instanceof Error ? cause.message : ""}`;
  return text.toUpperCase().includes("UNIQUE CONSTRAINT FAILED");
}

// Bonus 12: upload limits.
const MAX_UPLOAD_BYTES = 1_000_000;
const IMAGE_TYPES: Record<string, string> = { "image/png": ".png", "image/jpeg": ".jpg" };

/** Check the "magic bytes" at the start of the file against the claimed type. */
function looksLike(type: string, bytes: Uint8Array): boolean {
  if (type === "image/png") {
    return [0x89, 0x50, 0x4e, 0x47].every((b, i) => bytes[i] === b);
  }
  if (type === "image/jpeg") {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  return false;
}

/** Bonus 2: a live (not soft-deleted) task of this user. */
const liveOf = (userId: number) => and(eq(tasks.userId, userId), isNull(tasks.deletedAt));
const liveOwn = (id: number, userId: number) => and(eq(tasks.id, id), liveOf(userId));

/** The 404 body: the shared error shape plus the request id (Bonus 10). */
function notFound(c: Context<AuthEnv>) {
  return c.json({ error: "not found", requestId: c.get("requestId") }, 404);
}

/** Build the whole application around a database, so tests can give it their own. */
export function createApp(db: Db, options: AppOptions = {}) {
  // Bonus 8: OpenAPIHono is a Hono that also collects the route descriptions.
  // defaultHook turns every Zod failure (body, query or path) into our error shape.
  const app = new OpenAPIHono<AuthEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.json({ error: "validation failed", issues: result.error.issues }, 400);
      }
    },
  });
  const limiter = options.loginLimiter ?? new LoginLimiter();
  const welcomeTask = options.welcomeTask ?? true;
  const jwtSecret = options.jwtSecret ?? "dev-secret";
  const uploadDir = options.uploadDir ?? "./uploads";
  const hub = options.liveHub ?? new LiveHub();
  const kv = options.kv;
  const pool = options.pool ?? new Pool([db]);

  // Bonus 16: the cache key holds the user id too, so one user can never be served
  // another user's cached task.
  const cacheKey = (userId: number, id: number) => ["task", userId, id];
  const forget = async (userId: number, id: number) => {
    await kv?.delete(cacheKey(userId, id));
  };

  // Bonus 13: tell the owner's open browser tabs, and drop the stale cache entry.
  const changed = async (userId: number, event: LiveEvent & { task: Task }) => {
    await forget(userId, event.task.id);
    hub.notify(userId, event);
  };

  // Bonus 10: request id + one JSON log line. Registered first so it wraps everything.
  app.use("*", requestLog(options.logRequests ?? true));

  // Bonus 6: every request that talks to the database borrows one connection from the
  // pool for its whole duration and gives it back afterwards (also after an error).
  // Handlers use it as c.var.db. /health, /healthz and /docs need no connection.
  for (const path of ["/readyz", "/auth/*", "/api/*"]) {
    app.use(path, async (c, next) => {
      await pool.use(async (conn) => {
        c.set("db", conn);
        await next();
      });
    });
  }

  // Worked example: a health check.
  app.openapi(r.healthRoute, (c) => c.json({ ok: true }, 200));

  // Bonus 11: liveness (the process answers) and readiness (the database answers).
  app.openapi(r.healthzRoute, (c) => c.json({ ok: true }, 200));
  app.openapi(r.readyzRoute, async (c) => {
    try {
      await c.var.db.db.run(sql`SELECT 1`);
      return c.json({ ready: true }, 200);
    } catch {
      return c.json({ ready: false }, 503);
    }
  });

  // Auth routes. The body was already checked by RegisterBody (routes.ts).
  app.openapi(r.registerRoute, async (c) => {
    const { email, password } = c.req.valid("json");
    const existing = await c.var.db.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existing.length > 0) {
      return c.json({ error: "email already registered" }, 409);
    }

    const passwordHash = await hashPassword(password);
    try {
      // Bonus 2: the user and the welcome task are saved together or not at all.
      // If the second insert fails, the transaction undoes the first one too.
      const created = await c.var.db.db.transaction(async (tx) => {
        // Bonus 9: only the configured ADMIN_EMAIL becomes an admin.
        const role = email === options.adminEmail ? "admin" : "user";
        const [user] = await tx
          .insert(users)
          .values({ email, passwordHash, role })
          .returning({ id: users.id, email: users.email });
        if (welcomeTask) {
          await tx.insert(tasks).values({
            userId: user.id,
            title: WELCOME_TITLE,
            description: "This task was created together with your account.",
          });
        }
        return user;
      });
      return c.json(created, 201);
    } catch (err) {
      if (isUniqueEmailError(err)) {
        return c.json({ error: "email already registered" }, 409);
      }
      throw err;
    }
  });

  app.openapi(r.loginRoute, async (c) => {
    const { email, password } = c.req.valid("json");

    // Bonus 15: checked before the password, so even the right password gets a 429
    // while the email is locked out.
    const wait = limiter.retryAfterSeconds(email);
    if (wait !== null) {
      c.header("Retry-After", String(wait));
      return c.json({ error: "too many failed logins, try again later" }, 429);
    }

    const [user] = await c.var.db.db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    // Always run bcrypt once, even for an unknown email (see dummyHash above).
    const passwordOk = await checkPassword(
      password,
      user ? user.passwordHash : await dummyHash,
    );
    if (!user || !passwordOk) {
      limiter.recordFailure(email);
      return c.json({ error: "invalid email or password" }, 401);
    }

    limiter.clear(email);
    // Bonus 7: a signed JWT (user id in "sub", role in "role", one hour) instead of
    // a row in a sessions table.
    const token = await signToken(user.id, user.role, jwtSecret);
    return c.json({ token }, 200);
  });

  // Protect all /api/* routes
  app.use("/api/*", requireAuth(jwtSecret));

  // Task routes
  app.openapi(r.listTasksRoute, async (c) => {
    const userId = c.get("userId");
    const { page, limit, status } = c.req.valid("query");
    const whereClause = status
      ? and(liveOf(userId), eq(tasks.status, status))
      : liveOf(userId);

    const items = await c.var.db.db
      .select()
      .from(tasks)
      .where(whereClause)
      .orderBy(asc(tasks.id))
      .limit(limit)
      .offset((page - 1) * limit);

    const [countRow] = await c.var.db.db
      .select({ total: count() })
      .from(tasks)
      .where(whereClause);

    return c.json({ items, page, limit, total: Number(countRow?.total ?? 0) }, 200);
  });

  app.openapi(r.createTaskRoute, async (c) => {
    const body = c.req.valid("json");
    const [created] = await c.var.db.db
      .insert(tasks)
      .values({
        userId: c.get("userId"),
        title: body.title,
        status: body.status,
        priority: body.priority,
        description: body.description ?? null,
        dueDate: body.dueDate ?? null,
        // Bonus 14: remember when a task became done.
        doneAt: body.status === "done" ? sql`(strftime('%s','now'))` : null,
      })
      .returning();

    hub.notify(c.get("userId"), { type: "created", task: created });
    return c.json(created, 201);
  });

  app.openapi(r.getTaskRoute, async (c) => {
    const id = Number(c.req.valid("param").id);
    const userId = c.get("userId");

    // Bonus 16: a hit is answered from Deno KV without touching the database.
    const hit = kv ? await kv.get<Task>(cacheKey(userId, id)) : null;
    if (hit?.value) {
      c.header("x-cache", "HIT");
      return c.json(hit.value, 200);
    }

    const [task] = await c.var.db.db
      .select()
      .from(tasks)
      .where(liveOwn(id, userId))
      .limit(1);
    if (!task) {
      return notFound(c);
    }
    if (kv) {
      await kv.set(cacheKey(userId, id), task, { expireIn: CACHE_MS });
      c.header("x-cache", "MISS");
    }
    return c.json(task, 200);
  });

  app.openapi(r.putTaskRoute, async (c) => {
    const id = Number(c.req.valid("param").id);
    const body = c.req.valid("json");
    const userId = c.get("userId");
    // PUT replaces the whole task: a left-out description becomes null.
    const [updated] = await c.var.db.db
      .update(tasks)
      .set({
        title: body.title,
        status: body.status,
        priority: body.priority,
        description: body.description ?? null,
        dueDate: body.dueDate ?? null,
        // Bonus 14: keep the first done time while it stays done, clear it otherwise.
        doneAt: body.status === "done"
          ? sql`COALESCE(${tasks.doneAt}, strftime('%s','now'))`
          : null,
      })
      .where(liveOwn(id, userId))
      .returning();

    if (!updated) {
      return notFound(c);
    }
    await changed(userId, { type: "updated", task: updated });
    return c.json(updated, 200);
  });

  app.openapi(r.deleteTaskRoute, async (c) => {
    const id = Number(c.req.valid("param").id);
    // Bonus 2: soft delete. The row stays, marked with the time it was deleted,
    // and every other query skips it (liveOwn / liveOf).
    const userId = c.get("userId");
    const [deleted] = await c.var.db.db
      .update(tasks)
      .set({ deletedAt: sql`(strftime('%s','now'))` })
      .where(liveOwn(id, userId))
      .returning();

    if (!deleted) {
      return notFound(c);
    }
    await changed(userId, { type: "deleted", task: deleted });
    return c.json({ ok: true }, 200);
  });

  // Bonus 2: bring a soft-deleted task back. 404 if it is not this user's or not deleted.
  app.openapi(r.restoreTaskRoute, async (c) => {
    const id = Number(c.req.valid("param").id);
    const userId = c.get("userId");
    const [restored] = await c.var.db.db
      .update(tasks)
      .set({ deletedAt: null })
      .where(
        and(eq(tasks.id, id), eq(tasks.userId, userId), isNotNull(tasks.deletedAt)),
      )
      .returning();

    if (!restored) {
      return notFound(c);
    }
    await changed(userId, { type: "restored", task: restored });
    return c.json(restored, 200);
  });

  // Bonus 3: number of tasks per status, in one GROUP BY query.
  app.openapi(r.summaryRoute, async (c) => {
    return c.json(await summaryGrouped(c.var.db, c.get("userId")), 200);
  });

  // Bonus 9: admins only. requireAuth (above) answers 401; requireRole, listed as the
  // route's middleware in routes.ts, answers 403.
  app.openapi(r.adminUsersRoute, async (c) => {
    const rows = await c.var.db.db
      .select({
        id: users.id,
        email: users.email,
        role: users.role,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(asc(users.id));
    return c.json({ users: rows }, 200);
  });

  // Bonus 12: attach one image to a task.
  app.openapi(r.uploadRoute, async (c) => {
    const id = Number(c.req.valid("param").id);
    const userId = c.get("userId");
    const [task] = await c.var.db.db.select().from(tasks).where(liveOwn(id, userId));
    if (!task) {
      return notFound(c);
    }

    const file = (await c.req.parseBody())["file"];
    if (!(file instanceof File)) {
      return c.json({ error: "file required" }, 400);
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return c.json({ error: "file too large (at most 1 MB)" }, 413);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const ext = IMAGE_TYPES[file.type];
    // The browser's content type is only a claim: the first bytes must agree.
    if (!ext || !looksLike(file.type, bytes)) {
      return c.json({ error: "only PNG and JPEG images are allowed" }, 415);
    }

    // A generated name: the user's file name never touches the disk path.
    const name = `${crypto.randomUUID()}${ext}`;
    await Deno.mkdir(uploadDir, { recursive: true });
    await Deno.writeFile(`${uploadDir}/${name}`, bytes);

    const [updated] = await c.var.db.db
      .update(tasks)
      .set({ attachment: name, attachmentType: file.type })
      .where(liveOwn(id, userId))
      .returning();

    if (task.attachment) {
      // A new upload replaces the old file.
      await Deno.remove(`${uploadDir}/${task.attachment}`).catch(() => {});
    }
    await changed(userId, { type: "updated", task: updated });
    return c.json(updated, 201);
  });

  // Bonus 12: download it again, only for the owner.
  app.openapi(r.downloadRoute, async (c) => {
    const id = Number(c.req.valid("param").id);
    const [task] = await c.var.db.db
      .select()
      .from(tasks)
      .where(liveOwn(id, c.get("userId")));
    if (!task?.attachment || !task.attachmentType) {
      return notFound(c);
    }
    const bytes = await Deno.readFile(`${uploadDir}/${task.attachment}`);
    return c.body(bytes, 200, {
      "content-type": task.attachmentType,
      "x-content-type-options": "nosniff",
    });
  });

  // Bonus 13: live updates. A browser cannot put a header on a WebSocket, so the token
  // comes in the query (the request log never writes the query). It is checked before
  // the upgrade, like requireAuth does for /api.
  app.get("/ws", async (c) => {
    const user = await verifyToken(c.req.query("token") ?? "", jwtSecret);
    if (!user) {
      return c.json({ error: "unauthorized" }, 401);
    }
    if (c.req.header("upgrade")?.toLowerCase() !== "websocket") {
      return c.json({ error: "expected a WebSocket upgrade" }, 426);
    }
    const { socket, response } = Deno.upgradeWebSocket(c.req.raw);
    hub.add(user.userId, socket);
    return response;
  });

  // Bonus 8: the OpenAPI document, built from the routes above, and a docs page.
  app.openAPIRegistry.registerComponent("securitySchemes", "Bearer", {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT",
  });
  app.doc("/openapi.json", {
    openapi: "3.0.0",
    info: {
      title: "Tasks API",
      version: "1.0.0",
      description:
        "Assignment 5 by Berat Dere. Log in, then use Authorize with the token.",
    },
  });
  app.get("/docs", swaggerUI({ url: "/openapi.json" }));

  app.notFound((c) => notFound(c));
  app.onError((err, c) => {
    const requestId = c.get("requestId");
    // Broken JSON in a body: Hono's validator throws a 400 before Zod runs.
    if (err instanceof HTTPException && err.status === 400) {
      return c.json({
        error: "validation failed",
        issues: [{ message: "invalid JSON body" }],
        requestId,
      }, 400);
    }
    console.error(JSON.stringify({ requestId, error: String(err) })); // details stay in the log
    return c.json({ error: "internal error", requestId }, 500);
  });

  return app;
}
