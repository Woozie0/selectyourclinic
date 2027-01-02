import { Pool, type PoolClient } from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import type { DbActorContext } from "@syc/shared-types";
import { getEnv } from "../config/env.js";
import * as schema from "./schema.js";

export type AppDatabase = NodePgDatabase<typeof schema>;

let appPool: Pool | null = null;

export function getAppPool(): Pool {
  if (!appPool) {
    const env = getEnv();
    appPool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 20,
      idleTimeoutMillis: 30000,
    });
  }
  return appPool;
}

export async function closeAppPool(): Promise<void> {
  if (appPool) {
    await appPool.end();
    appPool = null;
  }
}

/**
 * Runtime privilege verification executed at boot (mandatory in production):
 * ensures the active pool is an unprivileged RLS-subject role (`syc_app`),
 * never `syc_migrator`, `postgres`, `SUPERUSER`, or `BYPASSRLS`.
 */
export async function assertUnprivilegedDbConnection(
  pool: Pool = getAppPool(),
): Promise<void> {
  const res = await pool.query<{
    rolname: string;
    rolsuper: boolean;
    rolbypassrls: boolean;
  }>(
    "SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user",
  );
  const row = res.rows[0];
  if (
    !row ||
    row.rolname === "syc_migrator" ||
    row.rolname === "postgres" ||
    row.rolname === "neondb_owner" ||
    row.rolsuper ||
    row.rolbypassrls
  ) {
    throw new Error(
      `[FAIL-FAST DB GUARD] Unsafe database role "${row?.rolname ?? "unknown"}" (rolsuper=${String(row?.rolsuper)}, rolbypassrls=${String(row?.rolbypassrls)}). Application must connect as unprivileged syc_app.`,
    );
  }
}

export function getRawAppDb(): AppDatabase {
  return drizzle(getAppPool(), { schema });
}

/**
 * Executes database operations inside an explicit PostgreSQL transaction on `syc_app`,
 * scoping `app.current_user_id`, `app.current_role`, and `app.current_clinic_id`
 * with `SET LOCAL` so connection-pool reuse can never leak tenant context.
 */
export async function withDbContext<T>(
  ctx: DbActorContext,
  fn: (tx: AppDatabase, client: PoolClient) => Promise<T>,
): Promise<T> {
  const pool = getAppPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const rlsRole = ctx.role === "SUPER_ADMIN" ? "PLATFORM_ADMIN" : ctx.role;
    const actorRole = ctx.role;
    await client.query(
      `SELECT
         set_config('app.current_user_id', $1, true),
         set_config('app.current_role', $2, true),
         set_config('app.current_clinic_id', $3, true),
         set_config('app.actor_role', $4, true)`,
      [ctx.userId, rlsRole, ctx.clinicId ?? "", actorRole],
    );

    const tx = drizzle(client, { schema });
    const result = await fn(tx, client);

    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function withPublicCatalogDbContext<T>(
  fn: (tx: AppDatabase, client: PoolClient) => Promise<T>,
): Promise<T> {
  const pool = getAppPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await client.query(
      `SELECT
         set_config('app.current_user_id', '', true),
         set_config('app.current_role', 'PUBLIC_ANON', true),
         set_config('app.current_clinic_id', '', true)`,
    );

    const tx = drizzle(client, { schema });
    const result = await fn(tx, client);

    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Helper to verify active PostgreSQL session settings inside tests or diagnostics.
 */
export async function readCurrentDbContext(tx: AppDatabase) {
  const res = await tx.execute(sql`
    SELECT
      current_user AS db_role,
      current_setting('app.current_user_id', true) AS actor_user_id,
      current_setting('app.current_role', true) AS actor_role,
      current_setting('app.current_clinic_id', true) AS actor_clinic_id
  `);
  return res.rows[0];
}
