import { readdirSync, readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { getEnv } from "../config/env.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

export async function runMigrations(migratorUrlOverride?: string) {
  const connectionString =
    migratorUrlOverride ??
    process.env.DATABASE_MIGRATOR_URL ??
    (getEnv().DATABASE_MIGRATOR_URL || undefined) ??
    process.env.DATABASE_URL_UNPOOLED ??
    (getEnv().DATABASE_URL_UNPOOLED || undefined);
  if (!connectionString) {
    throw new Error(
      "DATABASE_MIGRATOR_URL (or direct DATABASE_URL_UNPOOLED) is required to run migrations",
    );
  }
  const pool = new Pool({
    connectionString,
  });

  try {
    const db = drizzle(pool);
    const migrationsFolder = resolve(__dirname, "migrations");

    console.log("[db:migrate] Running Drizzle schema migrations as syc_migrator...");
    await migrate(db, { migrationsFolder });

    const sqlDir = resolve(__dirname, "sql");
    if (existsSync(sqlDir)) {
      const files = readdirSync(sqlDir)
        .filter((f) => f.endsWith(".sql"))
        .sort();
      for (const file of files) {
        console.log(`[db:migrate] Applying SQL hardening script: ${file}`);
        const sqlContent = readFileSync(resolve(sqlDir, file), "utf8");
        await pool.query(sqlContent);
      }
    }

    console.log("[db:migrate] Completed successfully.");
  } finally {
    await pool.end();
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith("migrate.ts") ||
    process.argv[1].endsWith("migrate.js"));

if (isDirectRun) {
  runMigrations().catch((err) => {
    console.error("[db:migrate] Failed:", err);
    process.exit(1);
  });
}
