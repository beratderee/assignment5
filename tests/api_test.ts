// Berat Dere - 2023502168
// Tests for Bonus 7 (JWT), Bonus 9 (roles) and Bonus 12 (file upload).
import { assert, assertEquals, assertMatch, assertNotEquals } from "@std/assert";
import { signToken } from "../src/auth.ts";
import {
  type App,
  freshApp,
  freshSetup,
  jsonRequest,
  registerAndLogin,
} from "./helpers.ts";

const SECRET = "dev-secret"; // the default secret of createApp in tests

/** Read the middle part of a JWT (the claims). It is only base64url, not secret. */
function claims(token: string): Record<string, unknown> {
  const part = token.split(".")[1].replaceAll("-", "+").replaceAll("_", "/");
  return JSON.parse(atob(part));
}

// ---------- Bonus 7: JWT instead of sessions ----------

Deno.test("Bonus 7: login returns a signed JWT with the user id and a one-hour expiry", async () => {
  const app = await freshApp();
  const { token, id } = await registerAndLogin(app, "jwt@example.com");
  assertEquals(token.split(".").length, 3); // header.payload.signature
  const c = claims(token);
  assertEquals(c.sub, String(id));
  assertEquals(c.role, "user");
  assertEquals(Number(c.exp) - Number(c.iat), 3600);
});

Deno.test("Bonus 7: a tampered, expired or foreign token is 401", async () => {
  const app = await freshApp();
  const { token, id } = await registerAndLogin(app, "jwt@example.com");
  assertEquals((await jsonRequest(app, "/api/tasks", { token })).status, 200);

  // 1. Change one character in the middle of the payload.
  const [h, p, s] = token.split(".");
  const i = Math.floor(p.length / 2);
  const tampered = `${h}.${p.slice(0, i)}${p[i] === "A" ? "B" : "A"}${
    p.slice(i + 1)
  }.${s}`;
  // 2. Expired ten seconds ago (exp is in Unix seconds).
  const expired = await signToken(id, "user", SECRET, Math.floor(Date.now() / 1000) - 10);
  // 3. Signed with another secret: someone who does not know ours.
  const foreign = await signToken(id, "admin", "not-the-server-secret");

  for (const bad of [tampered, expired, foreign]) {
    const res = await jsonRequest(app, "/api/tasks", { token: bad });
    assertEquals(res.status, 401);
    assertEquals(await res.json(), { error: "unauthorized" });
  }
});

Deno.test("Bonus 7: checking a token needs no database query", async () => {
  const queries: string[] = [];
  const { app } = await freshSetup({}, { onQuery: (q) => queries.push(q) });
  const { token } = await registerAndLogin(app, "jwt@example.com");

  queries.length = 0;
  // A valid token on a route that does not exist: only the auth middleware runs.
  const res = await jsonRequest(app, "/api/does-not-exist", { token });
  assertEquals(res.status, 404); // passed requireAuth, then not found
  assertEquals(queries.length, 0);
});

// ---------- Bonus 9: Roles (RBAC) ----------

Deno.test("Bonus 9: /api/admin/users is 401 without a token, 403 for a user, 200 for an admin", async () => {
  const app = await freshApp({ adminEmail: "boss@example.com" });
  const user = await registerAndLogin(app, "worker@example.com");
  const admin = await registerAndLogin(app, "boss@example.com");
  assertEquals(claims(admin.token).role, "admin");

  const anonymous = await jsonRequest(app, "/api/admin/users");
  assertEquals(anonymous.status, 401);
  assertEquals(await anonymous.json(), { error: "unauthorized" });

  const forbidden = await jsonRequest(app, "/api/admin/users", { token: user.token });
  assertEquals(forbidden.status, 403);
  assertEquals(await forbidden.json(), { error: "forbidden" });

  const ok = await jsonRequest(app, "/api/admin/users", { token: admin.token });
  assertEquals(ok.status, 200);
  const body = await ok.json();
  assertEquals(
    body.users.map((u: { email: string; role: string }) => [u.email, u.role]),
    [["worker@example.com", "user"], ["boss@example.com", "admin"]],
  );
  for (const u of body.users) {
    assertEquals("passwordHash" in u, false);
  }
});

Deno.test("Bonus 9: a user cannot make themselves admin with a self-made token", async () => {
  const app = await freshApp();
  const { id } = await registerAndLogin(app, "sneaky@example.com");
  // The role claim is inside the signature: without the secret it cannot be changed.
  const fake = await signToken(id, "admin", "guessed-secret");
  const res = await jsonRequest(app, "/api/admin/users", { token: fake });
  assertEquals(res.status, 401);
});

// ---------- Bonus 12: File upload ----------

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

async function upload(app: App, token: string, taskId: number, file?: File | string) {
  const form = new FormData();
  if (file !== undefined) form.append("file", file);
  return await app.request(`/api/tasks/${taskId}/attachment`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: form,
  });
}

async function setup() {
  const uploadDir = await Deno.makeTempDir();
  const app = await freshApp({ uploadDir });
  const { token } = await registerAndLogin(app, "files@example.com");
  const res = await jsonRequest(app, "/api/tasks", {
    method: "POST",
    token,
    body: { title: "with a picture" },
  });
  const task = await res.json();
  return { app, token, task, uploadDir };
}

Deno.test("Bonus 12: upload a PNG and download the same bytes", async () => {
  const { app, token, task, uploadDir } = await setup();

  const res = await upload(
    app,
    token,
    task.id,
    new File([PNG], "a.png", { type: "image/png" }),
  );
  assertEquals(res.status, 201);
  const updated = await res.json();
  assertEquals(updated.attachmentType, "image/png");
  // Stored under a generated name, not "a.png".
  assertMatch(updated.attachment, /^[0-9a-f-]{36}\.png$/);
  const files = [...Deno.readDirSync(uploadDir)].map((f) => f.name);
  assertEquals(files, [updated.attachment]);

  const down = await jsonRequest(app, `/api/tasks/${task.id}/attachment`, { token });
  assertEquals(down.status, 200);
  assertEquals(down.headers.get("content-type"), "image/png");
  assertEquals(new Uint8Array(await down.arrayBuffer()), PNG);
});

Deno.test("Bonus 12: no file is 400, too large is 413, a wrong type is 415", async () => {
  const { app, token, task } = await setup();

  assertEquals((await upload(app, token, task.id)).status, 400);
  assertEquals((await upload(app, token, task.id, "just text")).status, 400);

  const big = new Uint8Array(1_000_001);
  big.set(PNG);
  const tooLarge = await upload(
    app,
    token,
    task.id,
    new File([big], "big.png", { type: "image/png" }),
  );
  assertEquals(tooLarge.status, 413);

  const text = await upload(
    app,
    token,
    task.id,
    new File(["hello"], "a.txt", { type: "text/plain" }),
  );
  assertEquals(text.status, 415);

  // Claims to be a PNG, but the bytes are not.
  const fake = await upload(
    app,
    token,
    task.id,
    new File(["hello"], "a.png", { type: "image/png" }),
  );
  assertEquals(fake.status, 415);
  assertEquals((await fake.json()).error, "only PNG and JPEG images are allowed");
});

Deno.test("Bonus 12: only the owner can upload or download, and no file is 404", async () => {
  const { app, token, task } = await setup();
  const other = await registerAndLogin(app, "other@example.com");

  const empty = await jsonRequest(app, `/api/tasks/${task.id}/attachment`, { token });
  assertEquals(empty.status, 404);

  const png = new File([PNG], "a.png", { type: "image/png" });
  assertEquals((await upload(app, other.token, task.id, png)).status, 404);
  assertEquals((await upload(app, token, task.id, png)).status, 201);

  const stolen = await jsonRequest(app, `/api/tasks/${task.id}/attachment`, {
    token: other.token,
  });
  assertEquals(stolen.status, 404);
  assertNotEquals(stolen.headers.get("content-type"), "image/png");
});

// ---------- Bonus 8: OpenAPI and a docs page ----------

Deno.test("Bonus 8: /openapi.json lists every route with its failures and the Bearer scheme", async () => {
  const app = await freshApp();
  const res = await app.request("/openapi.json");
  assertEquals(res.status, 200);
  const doc = await res.json();

  const expected: Record<string, string[]> = {
    "/auth/register": ["post"],
    "/auth/login": ["post"],
    "/api/tasks": ["get", "post"],
    "/api/tasks/{id}": ["get", "put", "delete"],
    "/api/tasks/{id}/restore": ["post"],
    "/api/tasks/{id}/attachment": ["get", "post"],
    "/api/me/summary": ["get"],
    "/api/admin/users": ["get"],
  };
  for (const [path, methods] of Object.entries(expected)) {
    for (const method of methods) {
      const op = doc.paths[path]?.[method];
      assert(op, `${method.toUpperCase()} ${path} is missing`);
      if (path.startsWith("/api/")) {
        assert("401" in op.responses, `${method} ${path} has no 401`);
        assertEquals(op.security, [{ Bearer: [] }]);
      }
      if (path.includes("{id}")) {
        assert("404" in op.responses, `${method} ${path} has no 404`);
        assert("400" in op.responses, `${method} ${path} has no 400`);
      }
    }
  }
  assertEquals(doc.components.securitySchemes.Bearer.scheme, "bearer");
  // The body schema comes from the same Zod object that validates requests.
  assertEquals(doc.components.schemas.TaskBody.properties.title.maxLength, 100);
});

Deno.test("Bonus 8: /docs serves the Swagger UI page", async () => {
  const app = await freshApp();
  const res = await app.request("/docs");
  assertEquals(res.status, 200);
  const html = await res.text();
  assert(html.includes("swagger-ui"));
  assert(html.includes("/openapi.json"));
});

Deno.test("Bonus 8: validation errors keep the shared shape after the move to zod-openapi", async () => {
  const app = await freshApp();
  const { token } = await registerAndLogin(app, "shape@example.com");

  // a body sent without a JSON content type is still checked, not skipped
  const noType = await app.request("/api/tasks", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ status: "done" }),
  });
  assertEquals(noType.status, 400);
  assertEquals((await noType.json()).error, "validation failed");

  const badId = await jsonRequest(app, "/api/tasks/abc", { token });
  assertEquals(badId.status, 400);
  const body = await badId.json();
  assertEquals(body.error, "validation failed");
  assertEquals(body.issues[0].path, ["id"]);
});
