// Berat Dere - 2023502168
// Bonus 5: deno task seed  -> adds demo users and tasks to the configured database.
import { loadConfig } from "../src/config.ts";
import { createDb, migrate } from "../src/db.ts";
import { DEMO_EMAILS, DEMO_PASSWORD, seed } from "../src/seed.ts";

const config = loadConfig(Deno.env.toObject());
if (config.APP_ENV === "production") {
  console.error("Refusing to seed a production database (APP_ENV=production).");
  Deno.exit(1);
}

const db = createDb(config.DATABASE_URL, { authToken: config.DATABASE_AUTH_TOKEN });
await migrate(db);
const added = await seed(db);
db.client.close();

console.log(
  `Seeded ${config.DATABASE_URL}: ${added.users} users, ${added.tasks} tasks added.`,
);
console.log(
  `Log in as ${DEMO_EMAILS.join(" or ")} with the password "${DEMO_PASSWORD}".`,
);
