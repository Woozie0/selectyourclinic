import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { getEnv } from "../src/config/env.js";
import { closeAppPool } from "../src/db/client.js";
import { closeValkey } from "../src/infra/valkey.js";

describe("Patient Registration — Mandatory Email & Phone + Uniqueness", () => {
  let app: FastifyInstance;
  const env = getEnv();
  const origin = env.CORS_ALLOWED_ORIGINS[0] || "http://localhost:3000";
  const createdUserIds: string[] = [];

  const uniqueEmail = `reg-both-${randomUUID()}@patient.local`;
  const uniquePhone = `+336${String(Math.floor(10000000 + Math.random() * 89999999))}`;
  const password = "ValidPassword!2026";

  beforeAll(async () => {
    app = await buildApp({ env: { ...env, SUPER_ADMIN_EMAIL: "" } });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();

    if (createdUserIds.length > 0) {
      const pool = new pg.Pool({ connectionString: env.DATABASE_MIGRATOR_URL });
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.current_role', 'PLATFORM_ADMIN', true)");
        await client.query("SELECT set_config('app.actor_role', 'SUPER_ADMIN', true)");
        await client.query(
          "DELETE FROM user_sessions WHERE user_id = ANY($1::uuid[])",
          [createdUserIds],
        );
        await client.query(
          "DELETE FROM users WHERE id = ANY($1::uuid[])",
          [createdUserIds],
        );
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
        await pool.end();
      }
    }

    await closeAppPool();
    await closeValkey();
  });

  it("1. Rejects registration without an email (400)", async () => {
    const missingEmail = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      headers: { origin },
      payload: {
        firstName: "No",
        lastName: "Email",
        phone: `+336${String(Math.floor(10000000 + Math.random() * 89999999))}`,
        password,
      },
    });
    expect(missingEmail.statusCode).toBe(400);

    const emptyEmail = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      headers: { origin },
      payload: {
        firstName: "Empty",
        lastName: "Email",
        email: "   ",
        phone: `+336${String(Math.floor(10000000 + Math.random() * 89999999))}`,
        password,
      },
    });
    expect(emptyEmail.statusCode).toBe(400);
  });

  it("2. Rejects registration without a phone number (400)", async () => {
    const missingPhone = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      headers: { origin },
      payload: {
        firstName: "No",
        lastName: "Phone",
        email: `no-phone-${randomUUID()}@patient.local`,
        password,
      },
    });
    expect(missingPhone.statusCode).toBe(400);
  });

  it("3. Succeeds with both valid email and phone, and allows login via EITHER email or phone", async () => {
    const regRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      headers: { origin },
      payload: {
        firstName: "Alex",
        lastName: "Morgan",
        email: uniqueEmail.toUpperCase(),
        phone: uniquePhone,
        password,
        preferredLocale: "en",
        countryCode: "FR",
      },
    });
    expect(regRes.statusCode).toBe(201);
    const regJson = regRes.json<{ user: { id: string; email: string } }>();
    createdUserIds.push(regJson.user.id);
    expect(regJson.user.email).toBe(uniqueEmail.toLowerCase());

    // Login with email
    const emailLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { origin },
      payload: { identifier: uniqueEmail, password },
    });
    expect(emailLogin.statusCode).toBe(200);
    expect(emailLogin.json<{ user: { id: string } }>().user.id).toBe(regJson.user.id);

    // Login with phone
    const phoneLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { origin },
      payload: { identifier: uniquePhone, password },
    });
    expect(phoneLogin.statusCode).toBe(200);
    expect(phoneLogin.json<{ user: { id: string } }>().user.id).toBe(regJson.user.id);
  });

  it("4. Rejects duplicate email OR duplicate phone with 409 Conflict (no duplicate accounts)", async () => {
    // Duplicate email with a different phone
    const dupEmail = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      headers: { origin },
      payload: {
        firstName: "Dup",
        lastName: "Email",
        email: uniqueEmail,
        phone: `+336${String(Math.floor(10000000 + Math.random() * 89999999))}`,
        password,
      },
    });
    expect(dupEmail.statusCode).toBe(409);
    expect(dupEmail.json<{ code: string }>().code).toBe("EMAIL_ALREADY_REGISTERED");

    // Duplicate phone with a different email
    const dupPhone = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      headers: { origin },
      payload: {
        firstName: "Dup",
        lastName: "Phone",
        email: `dup-phone-${randomUUID()}@patient.local`,
        phone: uniquePhone,
        password,
      },
    });
    expect(dupPhone.statusCode).toBe(409);
    expect(dupPhone.json<{ code: string }>().code).toBe("PHONE_ALREADY_REGISTERED");
  });
});
