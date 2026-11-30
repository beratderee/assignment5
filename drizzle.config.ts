// Berat Dere - 2023502168
// Bonus 1: Drizzle Kit reads schema.ts and writes the SQL migrations to ./drizzle.
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "./src/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: "file:./tasks.db" },
});
