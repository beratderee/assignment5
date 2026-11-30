// Berat Dere - 2023502168
// Bonus 8: every route described once with createRoute. The same Zod schemas validate
// the requests (in app.ts) and produce /openapi.json, so the docs cannot drift.
import { createRoute, z } from "@hono/zod-openapi";
import type { MiddlewareHandler } from "hono";
import { type AuthEnv, requireRole } from "./auth.ts";
import { ROLES, TASK_PRIORITIES, TASK_STATUSES } from "./schema.ts";

/**
 * zod-openapi only validates a JSON body when the request says Content-Type:
 * application/json. Without it the handler would get no body at all, so refuse it here
 * with the shared 400 shape.
 */
const jsonOnly: MiddlewareHandler<AuthEnv> = async (c, next) => {
  const type = c.req.header("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) {
    return c.json({
      error: "validation failed",
      issues: [{ message: "the body must be JSON (Content-Type: application/json)" }],
    }, 400);
  }
  await next();
};

// ---------- Schemas ----------

// Emails are compared in lower case, so "A@x.com" and "a@x.com" are one account.
const Email = z.string().trim().toLowerCase().email().openapi({
  example: "a@example.com",
});

// Register: a new password must be at least 8 characters.
export const RegisterBody = z.object({
  email: Email,
  password: z.string().min(8).openapi({ example: "secret123" }),
}).openapi("RegisterBody");

// Login: any non-empty password is checked against the hash, so a short wrong
// password gets the same 401 as a long wrong one (not a 400 that hints at the rules).
export const LoginBody = z.object({
  email: Email,
  password: z.string().min(1).openapi({ example: "secret123" }),
}).openapi("LoginBody");

export const TaskBody = z.object({
  title: z.string().min(1).max(100).openapi({ example: "Finish Assignment 5" }),
  status: z.enum(TASK_STATUSES).default("todo"),
  priority: z.enum(TASK_PRIORITIES).default("medium"),
  description: z.string().max(500).optional().openapi({ example: "tests and README" }),
  // Bonus 1: the field added with the second migration.
  dueDate: z.iso.date().optional().openapi({ example: "2026-12-04" }),
}).openapi("TaskBody");

export const ListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1).openapi({ example: 1 }),
  limit: z.coerce.number().int().min(1).max(100).default(20).openapi({ example: 20 }),
  status: z.enum(TASK_STATUSES).optional(),
});

const IdParam = z.object({
  id: z.string().regex(/^\d+$/, "must be a positive whole number").openapi({
    param: { name: "id", in: "path" },
    example: "1",
  }),
});

const Task = z.object({
  id: z.number().int(),
  userId: z.number().int(),
  title: z.string(),
  status: z.enum(TASK_STATUSES),
  priority: z.enum(TASK_PRIORITIES),
  description: z.string().nullable(),
  createdAt: z.number().int().openapi({ description: "Unix seconds" }),
  deletedAt: z.number().int().nullable().openapi({ description: "Bonus 2" }),
  doneAt: z.number().int().nullable().openapi({ description: "Bonus 14" }),
  dueDate: z.string().nullable().openapi({ description: "Bonus 1, YYYY-MM-DD" }),
  attachment: z.string().nullable().openapi({ description: "Bonus 12" }),
  attachmentType: z.string().nullable(),
}).openapi("Task");

const ErrorBody = z.object({
  error: z.string().openapi({ example: "validation failed" }),
  issues: z.array(z.unknown()).optional(),
  requestId: z.string().optional(),
}).openapi("Error");

const Summary = z.object({
  "todo": z.number().int(),
  "in-progress": z.number().int(),
  "done": z.number().int(),
  total: z.number().int(),
}).openapi("Summary");

const PublicUser = z.object({
  id: z.number().int(),
  email: z.string(),
  role: z.enum(ROLES),
  createdAt: z.number().int(),
}).openapi("PublicUser");

// ---------- Helpers for the responses ----------

const json = <T extends z.ZodType>(schema: T, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const jsonBody = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});
const err = (description: string) => json(ErrorBody, description);
const E400 = err("Bad body, query or id (validation failed)");
const E401 = err("Missing, bad or expired token");
const E404 = err("Not found, or not yours");
const bearer = [{ Bearer: [] }];

// ---------- Routes ----------

export const healthRoute = createRoute({
  method: "get",
  path: "/health",
  tags: ["health"],
  responses: { 200: json(z.object({ ok: z.boolean() }), "The server answers") },
});

export const healthzRoute = createRoute({
  method: "get",
  path: "/healthz",
  tags: ["health"],
  summary: "Liveness (Bonus 11)",
  responses: { 200: json(z.object({ ok: z.boolean() }), "The process is up") },
});

export const readyzRoute = createRoute({
  method: "get",
  path: "/readyz",
  tags: ["health"],
  summary: "Readiness: the database answers (Bonus 11)",
  responses: {
    200: json(z.object({ ready: z.boolean() }), "Ready"),
    503: json(z.object({ ready: z.boolean() }), "The database does not answer"),
  },
});

export const registerRoute = createRoute({
  middleware: [jsonOnly] as const,
  method: "post",
  path: "/auth/register",
  tags: ["auth"],
  request: { body: jsonBody(RegisterBody) },
  responses: {
    201: json(z.object({ id: z.number().int(), email: z.string() }), "Created"),
    400: E400,
    409: err("Email already registered"),
  },
});

export const loginRoute = createRoute({
  middleware: [jsonOnly] as const,
  method: "post",
  path: "/auth/login",
  tags: ["auth"],
  request: { body: jsonBody(LoginBody) },
  responses: {
    200: json(z.object({ token: z.string() }), "A JWT, valid for one hour"),
    400: E400,
    401: err("Wrong email or password (same message for both)"),
    429: {
      ...err("Too many failed logins (Bonus 15)"),
      headers: z.object({ "Retry-After": z.string() }),
    },
  },
});

export const listTasksRoute = createRoute({
  method: "get",
  path: "/api/tasks",
  tags: ["tasks"],
  security: bearer,
  request: { query: ListQuery },
  responses: {
    200: json(
      z.object({
        items: z.array(Task),
        page: z.number().int(),
        limit: z.number().int(),
        total: z.number().int(),
      }),
      "One page of my tasks",
    ),
    400: E400,
    401: E401,
  },
});

export const createTaskRoute = createRoute({
  middleware: [jsonOnly] as const,
  method: "post",
  path: "/api/tasks",
  tags: ["tasks"],
  security: bearer,
  request: { body: jsonBody(TaskBody) },
  responses: { 201: json(Task, "Created"), 400: E400, 401: E401 },
});

export const getTaskRoute = createRoute({
  method: "get",
  path: "/api/tasks/{id}",
  tags: ["tasks"],
  security: bearer,
  request: { params: IdParam },
  responses: { 200: json(Task, "One task"), 400: E400, 401: E401, 404: E404 },
});

export const putTaskRoute = createRoute({
  middleware: [jsonOnly] as const,
  method: "put",
  path: "/api/tasks/{id}",
  tags: ["tasks"],
  security: bearer,
  request: { params: IdParam, body: jsonBody(TaskBody) },
  responses: { 200: json(Task, "Updated"), 400: E400, 401: E401, 404: E404 },
});

export const deleteTaskRoute = createRoute({
  method: "delete",
  path: "/api/tasks/{id}",
  tags: ["tasks"],
  security: bearer,
  summary: "Soft delete (Bonus 2)",
  request: { params: IdParam },
  responses: {
    200: json(z.object({ ok: z.boolean() }), "Deleted"),
    400: E400,
    401: E401,
    404: E404,
  },
});

export const restoreTaskRoute = createRoute({
  method: "post",
  path: "/api/tasks/{id}/restore",
  tags: ["tasks"],
  security: bearer,
  summary: "Restore a deleted task (Bonus 2)",
  request: { params: IdParam },
  responses: {
    200: json(Task, "Restored"),
    400: E400,
    401: E401,
    404: err("Not deleted, or not yours"),
  },
});

export const uploadRoute = createRoute({
  method: "post",
  path: "/api/tasks/{id}/attachment",
  tags: ["tasks"],
  security: bearer,
  summary: "Attach a PNG or JPEG of at most 1 MB (Bonus 12)",
  request: {
    params: IdParam,
    body: {
      content: {
        "multipart/form-data": {
          schema: z.object({
            file: z.any().openapi({ type: "string", format: "binary" }),
          }),
        },
      },
    },
  },
  responses: {
    201: json(Task, "Stored"),
    400: err("No file"),
    401: E401,
    404: E404,
    413: err("Larger than 1 MB"),
    415: err("Not a PNG or JPEG"),
  },
});

export const downloadRoute = createRoute({
  method: "get",
  path: "/api/tasks/{id}/attachment",
  tags: ["tasks"],
  security: bearer,
  summary: "Download the attachment (Bonus 12)",
  request: { params: IdParam },
  responses: {
    200: {
      description: "The image",
      content: {
        "image/png": { schema: z.string().openapi({ format: "binary" }) },
        "image/jpeg": { schema: z.string().openapi({ format: "binary" }) },
      },
    },
    400: E400,
    401: E401,
    404: err("No attachment, or not yours"),
  },
});

export const summaryRoute = createRoute({
  method: "get",
  path: "/api/me/summary",
  tags: ["tasks"],
  security: bearer,
  summary: "Tasks per status, one GROUP BY query (Bonus 3)",
  responses: { 200: json(Summary, "Counts"), 401: E401 },
});

export const adminUsersRoute = createRoute({
  method: "get",
  path: "/api/admin/users",
  tags: ["admin"],
  security: bearer,
  summary: "All users, admins only (Bonus 9)",
  middleware: [requireRole("admin")] as const,
  responses: {
    200: json(z.object({ users: z.array(PublicUser) }), "Users without hashes"),
    401: E401,
    403: err("Logged in, but not an admin"),
  },
});
