// Berat Dere - 2023502168
// Tests for register, login and the auth middleware (R3, R5, R7).
import { assert, assertEquals } from "@std/assert";
import { freshApp, jsonRequest, registerAndLogin } from "./helpers.ts";

Deno.test("register answers 201 with id and email only, never the hash", async () => {
  const app = await freshApp();
  const res = await jsonRequest(app, "/auth/register", {
    method: "POST",
    body: { email: "berat@example.com", password: "secret123" },
  });
  assertEquals(res.status, 201);
  const body = await res.json();
  assertEquals(Object.keys(body).sort(), ["email", "id"]);
  assertEquals(body.email, "berat@example.com");
  assert(typeof body.id === "number");
});

Deno.test("register with a taken email is 409, also in other letter case", async () => {
  const app = await freshApp();
  const first = await jsonRequest(app, "/auth/register", {
    method: "POST",
    body: { email: "same@example.com", password: "secret123" },
  });
  assertEquals(first.status, 201);

  for (const email of ["same@example.com", "SAME@Example.com"]) {
    const again = await jsonRequest(app, "/auth/register", {
      method: "POST",
      body: { email, password: "another123" },
    });
    assertEquals(again.status, 409);
    assertEquals((await again.json()).error, "email already registered");
  }
});

Deno.test("register with a bad body is 400 in the shared error shape", async () => {
  const app = await freshApp();
  const badBodies = [
    { email: "not-an-email", password: "secret123" }, // bad email
    { email: "ok@example.com", password: "short" }, // password under 8
    { email: "ok@example.com" }, // password missing
  ];
  for (const body of badBodies) {
    const res = await jsonRequest(app, "/auth/register", { method: "POST", body });
    assertEquals(res.status, 400);
    const json = await res.json();
    assertEquals(json.error, "validation failed");
    assert(Array.isArray(json.issues) && json.issues.length > 0);
  }

  // Broken JSON is a 400 too, not a crash.
  const broken = await app.request("/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{ this is not json",
  });
  assertEquals(broken.status, 400);
  assertEquals((await broken.json()).error, "validation failed");
});

Deno.test("login with the right password returns a token that opens /api", async () => {
  const app = await freshApp();
  const { token } = await registerAndLogin(app, "login@example.com", "secret123");
  assert(token.length > 10);

  const res = await jsonRequest(app, "/api/tasks", { token });
  assertEquals(res.status, 200);
});

Deno.test("wrong password and unknown email give the same 401", async () => {
  const app = await freshApp();
  await registerAndLogin(app, "known@example.com", "secret123");

  const attempts = [
    { email: "known@example.com", password: "wrong-password" },
    { email: "known@example.com", password: "wrong" }, // short, still 401 not 400
    { email: "nobody@example.com", password: "secret123" },
  ];
  for (const body of attempts) {
    const res = await jsonRequest(app, "/auth/login", { method: "POST", body });
    assertEquals(res.status, 401);
    assertEquals(await res.json(), { error: "invalid email or password" });
  }
});

Deno.test("/api without a token or with a fake token is 401", async () => {
  const app = await freshApp();

  const noToken = await jsonRequest(app, "/api/tasks");
  assertEquals(noToken.status, 401);
  assertEquals(await noToken.json(), { error: "unauthorized" });

  const fake = await jsonRequest(app, "/api/tasks", { token: crypto.randomUUID() });
  assertEquals(fake.status, 401);
  assertEquals(await fake.json(), { error: "unauthorized" });

  const notBearer = await app.request("/api/tasks", {
    headers: { authorization: "Basic abc" },
  });
  assertEquals(notBearer.status, 401);
});
