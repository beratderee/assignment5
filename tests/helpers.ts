// Berat Dere - 2023502168
import { type AppOptions, createApp } from "../src/app.ts";
import { createDb, type Db, type DbOptions, migrate } from "../src/db.ts";

export type App = ReturnType<typeof createApp>;

/**
 * Every test gets a fresh, empty database in its own temporary file.
 * (An in-memory database loses its tables after a transaction with libSQL,
 * so a temporary file is the safe choice.)
 * Returns the app and the database, for tests that look at the rows directly.
 */
export async function freshSetup(
  options: AppOptions = {},
  dbOptions: DbOptions = {},
): Promise<{ app: App; db: Db }> {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const db = createDb(`file:${file}`, dbOptions);
  await migrate(db);
  // The required-part tests count tasks exactly, so the welcome task (Bonus 2) is off
  // unless a test turns it on.
  const app = createApp(db, { logRequests: false, welcomeTask: false, ...options });
  return { app, db };
}

/** The usual case: only the app. */
export async function freshApp(options: AppOptions = {}): Promise<App> {
  return (await freshSetup(options)).app;
}

/** Send a JSON request to the app with optional Bearer token. */
export function jsonRequest(
  app: App,
  path: string,
  opts: { method?: string; body?: unknown; token?: string } = {},
) {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) {
    headers["content-type"] = "application/json";
  }
  if (opts.token) {
    headers["authorization"] = `Bearer ${opts.token}`;
  }
  return app.request(path, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
}

/** Register a user and log in, returning their bearer token and user info. */
export async function registerAndLogin(
  app: App,
  email: string,
  password = "password123",
): Promise<{ id: number; email: string; token: string }> {
  const reg = await jsonRequest(app, "/auth/register", {
    method: "POST",
    body: { email, password },
  });
  if (reg.status !== 201) {
    throw new Error(`Expected 201 from register, got ${reg.status}`);
  }
  const user = (await reg.json()) as { id: number; email: string };

  const login = await jsonRequest(app, "/auth/login", {
    method: "POST",
    body: { email, password },
  });
  if (login.status !== 200) {
    throw new Error(`Expected 200 from login, got ${login.status}`);
  }
  const { token } = (await login.json()) as { token: string };
  return { ...user, token };
}
