// Berat Dere - 2023502168
// Bonus 11: read every setting once, check it with Zod, and stop early when it is wrong.
import { z } from "zod";

/** Secrets that are fine on a laptop but must never be used in production. */
const DEV_SECRETS = ["dev-secret", "change-me"];

const configSchema = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(8000),
    DATABASE_URL: z.string().min(1).default("file:./tasks.db"),
    // Bonus 19: the token of a hosted database (Turso). Only from the environment.
    DATABASE_AUTH_TOKEN: z.string().min(1).optional(),
    JWT_SECRET: z.string().min(1).default("dev-secret"),
    APP_ENV: z.enum(["development", "test", "production"]).default("development"),
    // Bonus 9: the account registered with this email becomes an admin.
    ADMIN_EMAIL: z.string().trim().toLowerCase().email().optional(),
    // Bonus 12: where uploaded files are stored (kept out of Git and the zip).
    UPLOAD_DIR: z.string().min(1).default("./uploads"),
    // Bonus 14: when the purge job runs (cron syntax) and how old "old" is.
    PURGE_CRON: z.string().min(9).default("0 3 * * *"),
    PURGE_DAYS: z.coerce.number().int().min(1).default(30),
    // Bonus 6: how many SQLite connections the pool opens.
    POOL_SIZE: z.coerce.number().int().min(1).max(32).default(4),
    // Bonus 16: where Deno KV keeps the cache (empty = Deno's default place).
    KV_PATH: z.string().optional(),
  })
  .superRefine((cfg, ctx) => {
    if (cfg.APP_ENV !== "production") return;
    if (DEV_SECRETS.includes(cfg.JWT_SECRET)) {
      ctx.addIssue({
        code: "custom",
        path: ["JWT_SECRET"],
        message: "the default development secret is not allowed in production",
      });
    } else if (cfg.JWT_SECRET.length < 32) {
      ctx.addIssue({
        code: "custom",
        path: ["JWT_SECRET"],
        message: "must be at least 32 characters in production",
      });
    }
  });

export type Config = z.infer<typeof configSchema>;

/**
 * Build the config from environment variables (usually Deno.env.toObject()).
 * Throws one readable message listing every wrong setting.
 */
export function loadConfig(env: Record<string, string | undefined>): Config {
  // An empty value counts as "not set", so the default is used.
  const cleaned = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined && value !== ""),
  );
  const parsed = configSchema.safeParse(cleaned);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join("\n")}`);
  }
  return parsed.data;
}
