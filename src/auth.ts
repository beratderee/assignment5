// Berat Dere - 2023502168
import bcrypt from "bcryptjs";
import type { MiddlewareHandler } from "hono";
import { jwtVerify, SignJWT } from "jose";
import type { Db } from "./db.ts";
import { type Role, ROLES } from "./schema.ts";

export type AuthEnv = {
  Variables: {
    userId: number;
    role: Role; // Bonus 9: read from the token's "role" claim
    requestId: string; // Bonus 10: set by requestLog for every request
    db: Db; // Bonus 6: the connection this request borrowed from the pool
  };
};

export const hashPassword = (plain: string) => bcrypt.hash(plain, 10);
export const checkPassword = (plain: string, hash: string) => bcrypt.compare(plain, hash);

// ---------- Bonus 7: JWT instead of sessions ----------

const key = (secret: string) => new TextEncoder().encode(secret);

/**
 * Sign a token that says "this is user `userId` with role `role`" for one hour.
 * HS256: the same secret signs and verifies, so only this server can make one.
 */
export function signToken(
  userId: number,
  role: Role,
  secret: string,
  expiresIn: string | number = "1h",
): Promise<string> {
  return new SignJWT({ role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(userId))
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(key(secret));
}

/** The user in a valid token, or null for a bad, tampered, expired or foreign token. */
export async function verifyToken(
  token: string,
  secret: string,
): Promise<{ userId: number; role: Role } | null> {
  try {
    const { payload } = await jwtVerify(token, key(secret), {
      algorithms: ["HS256"], // never accept "none" or another algorithm
      requiredClaims: ["sub", "exp"],
    });
    const userId = Number(payload.sub);
    if (!Number.isSafeInteger(userId) || userId <= 0) return null;
    const role = ROLES.find((r) => r === payload.role);
    if (!role) return null;
    return { userId, role };
  } catch {
    return null; // bad signature, malformed or expired
  }
}

/**
 * Require a valid Bearer JWT and attach userId and role to the Hono context.
 * No database lookup: the signature proves who the caller is.
 */
export function requireAuth(secret: string): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    const header = c.req.header("authorization");
    const match = header?.match(/^Bearer\s+(\S+)$/i);
    if (!match) {
      return c.json({ error: "unauthorized" }, 401);
    }

    const user = await verifyToken(match[1], secret);
    if (user === null) {
      return c.json({ error: "unauthorized" }, 401);
    }

    c.set("userId", user.userId);
    c.set("role", user.role);
    await next();
  };
}

// ---------- Bonus 9: Roles (RBAC) ----------

/**
 * Allow only some roles. Runs after requireAuth.
 * 401 = we do not know who you are; 403 = we know, and you may not do this.
 */
export function requireRole(...roles: Role[]): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    const role = c.get("role");
    if (!role) return c.json({ error: "unauthorized" }, 401);
    if (!roles.includes(role)) return c.json({ error: "forbidden" }, 403);
    await next();
  };
}
