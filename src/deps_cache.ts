// Berat Dere - 2023502168
// Bonus 17: only imports the npm/jsr packages, so the Dockerfile can download and
// cache them in their own layer before the rest of src/ is copied.
import "hono";
import "@hono/zod-openapi";
import "@hono/swagger-ui";
import "zod";
import "bcryptjs";
import "jose";
import "drizzle-orm";
import "drizzle-orm/libsql";
import "drizzle-orm/libsql/migrator";
import "drizzle-orm/sqlite-core";
import "@libsql/client";
