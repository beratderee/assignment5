// Berat Dere - 2023502168
// Tests for Bonus 10 (request ids), Bonus 11 (health, readiness, config)
// and Bonus 15 (login rate limit).
import { assert, assertEquals, assertMatch, assertThrows } from "@std/assert";
import { loadConfig } from "../src/config.ts";
import { LoginLimiter } from "../src/rate_limit.ts";
import { freshApp, freshSetup, jsonRequest, registerAndLogin } from "./helpers.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// ---------- Bonus 10: Logging and request ids ----------

Deno.test("Bonus 10: every response has its own x-request-id header", async () => {
  const app = await freshApp();
  const a = await app.request("/health");
  const b = await app.request("/health");
  assertMatch(a.headers.get("x-request-id") ?? "", UUID);
  assertMatch(b.headers.get("x-request-id") ?? "", UUID);
  assert(a.headers.get("x-request-id") !== b.headers.get("x-request-id"));

  // also on a 401 from the auth middleware
  const denied = await app.request("/api/tasks");
  assertEquals(denied.status, 401);
  assertMatch(denied.headers.get("x-request-id") ?? "", UUID);
});

Deno.test("Bonus 10: the log line has no password and no token", async () => {
  const lines: string[] = [];
  const realLog = console.log;
  console.log = (msg: string) => lines.push(String(msg));
  try {
    const app = await freshApp({ logRequests: true });
    await jsonRequest(app, "/auth/register", {
      method: "POST",
      body: { email: "log@example.com", password: "my-secret-pass" },
    });
    const login = await jsonRequest(app, "/auth/login", {
      method: "POST",
      body: { email: "log@example.com", password: "my-secret-pass" },
    });
    const { token } = await login.json();
    await jsonRequest(app, "/api/tasks", { token });

    assertEquals(lines.length, 3);
    const entry = JSON.parse(lines[2]);
    assertEquals(entry.method, "GET");
    assertEquals(entry.path, "/api/tasks");
    assertEquals(entry.status, 200);
    assertMatch(entry.requestId, UUID);
    const all = lines.join("\n");
    assert(!all.includes("my-secret-pass"), "password leaked into the log");
    assert(!all.includes(token), "token leaked into the log");
  } finally {
    console.log = realLog;
  }
});

Deno.test("Bonus 10: a 500 hides the details but carries the request id", async () => {
  const { app, db } = await freshSetup();
  const { token } = await registerAndLogin(app, "boom@example.com");
  db.client.close(); // the token is still valid, but every database call now throws
  const realError = console.error;
  console.error = () => {}; // the real error is logged; keep the test output clean
  try {
    const res = await jsonRequest(app, "/api/tasks", { token });
    assertEquals(res.status, 500);
    const body = await res.json();
    assertEquals(body.error, "internal error");
    assertEquals(body.requestId, res.headers.get("x-request-id"));
  } finally {
    console.error = realError;
  }
});

// ---------- Bonus 11: Health, readiness and configuration ----------

Deno.test("Bonus 11: /healthz is 200, /readyz is 200 and 503 without a database", async () => {
  const { app, db } = await freshSetup();
  assertEquals(await (await app.request("/healthz")).json(), { ok: true });

  const ready = await app.request("/readyz");
  assertEquals(ready.status, 200);
  assertEquals(await ready.json(), { ready: true });

  db.client.close(); // simulate a lost database
  const notReady = await app.request("/readyz");
  assertEquals(notReady.status, 503);
  assertEquals(await notReady.json(), { ready: false });
});

Deno.test("Bonus 11: config has defaults and reads the environment", () => {
  assertEquals(loadConfig({}), {
    PORT: 8000,
    DATABASE_URL: "file:./tasks.db",
    JWT_SECRET: "dev-secret",
    APP_ENV: "development",
    UPLOAD_DIR: "./uploads",
    PURGE_CRON: "0 3 * * *",
    PURGE_DAYS: 30,
    POOL_SIZE: 4,
  });
  const cfg = loadConfig({ PORT: "9000", APP_ENV: "test", DATABASE_URL: "" });
  assertEquals(cfg.PORT, 9000);
  assertEquals(cfg.APP_ENV, "test");
  assertEquals(cfg.DATABASE_URL, "file:./tasks.db"); // empty means "use the default"
});

Deno.test("Bonus 11: bad configuration is refused with a clear message", () => {
  assertThrows(() => loadConfig({ PORT: "abc" }), Error, "PORT");
  assertThrows(() => loadConfig({ PORT: "70000" }), Error, "PORT");
  assertThrows(() => loadConfig({ APP_ENV: "staging" }), Error, "APP_ENV");
  // production refuses the dev secret and short secrets
  assertThrows(
    () => loadConfig({ APP_ENV: "production" }),
    Error,
    "default development secret",
  );
  assertThrows(
    () => loadConfig({ APP_ENV: "production", JWT_SECRET: "change-me" }),
    Error,
    "default development secret",
  );
  assertThrows(
    () => loadConfig({ APP_ENV: "production", JWT_SECRET: "too-short" }),
    Error,
    "at least 32",
  );
  const ok = loadConfig({ APP_ENV: "production", JWT_SECRET: "x".repeat(32) });
  assertEquals(ok.APP_ENV, "production");
});

// ---------- Bonus 15: Rate limit on login ----------

/** A clock the test can move forward, so nobody waits a real minute. */
function fakeClock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => (now += ms) };
}

function login(app: Awaited<ReturnType<typeof freshApp>>, password: string) {
  return jsonRequest(app, "/auth/login", {
    method: "POST",
    body: { email: "rate@example.com", password },
  });
}

Deno.test("Bonus 15: after 5 failures the 6th login is 429, even with the right password", async () => {
  const clock = fakeClock();
  const app = await freshApp({ loginLimiter: new LoginLimiter(5, 60_000, clock.now) });
  await jsonRequest(app, "/auth/register", {
    method: "POST",
    body: { email: "rate@example.com", password: "right-password" },
  });

  for (let i = 0; i < 5; i++) {
    assertEquals((await login(app, "wrong-password")).status, 401);
    clock.advance(1_000);
  }

  const locked = await login(app, "right-password");
  assertEquals(locked.status, 429);
  assertEquals(locked.headers.get("Retry-After"), "55"); // 60 s window, 5 s passed
  assertEquals((await locked.json()).error, "too many failed logins, try again later");

  // Another email is not affected.
  const other = await jsonRequest(app, "/auth/login", {
    method: "POST",
    body: { email: "someone-else@example.com", password: "whatever1" },
  });
  assertEquals(other.status, 401);

  // When the window is over, the right password works again.
  clock.advance(56_000);
  assertEquals((await login(app, "right-password")).status, 200);
});

Deno.test("Bonus 15: a successful login before the lockout clears the counter", async () => {
  const clock = fakeClock();
  const app = await freshApp({ loginLimiter: new LoginLimiter(5, 60_000, clock.now) });
  await jsonRequest(app, "/auth/register", {
    method: "POST",
    body: { email: "rate@example.com", password: "right-password" },
  });

  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < 4; i++) {
      assertEquals((await login(app, "wrong-password")).status, 401);
    }
    assertEquals((await login(app, "right-password")).status, 200); // resets to 0
  }
  // 8 failures in total, but never 5 in a row: no 429.
});
