import { config as loadDotenv } from "dotenv";
import { resolve } from "node:path";
import { defineConfig } from "drizzle-kit";

loadDotenv({ path: resolve(process.cwd(), "../../.env") });

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./src/db/migrations",
  dialect: "postgresql",
  dbCredentials: {
    url:
      process.env.DATABASE_MIGRATOR_URL ??
      "postgres://syc_migrator:syc_migrator_dev_pw@localhost:5432/selectyourclinic",
  },
  strict: true,
  verbose: true,
});
