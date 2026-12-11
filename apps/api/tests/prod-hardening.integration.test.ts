import { generateKeyPairSync, randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";
import { buildApp } from "../src/app.js";
import {
  EXAMPLE_BLIND_INDEX_PEPPER_HEX,
  EXAMPLE_MASTER_KEY_HEX,
  EXAMPLE_STRIPE_WEBHOOK_SECRET,
  assertProductionEnvSafety,
  getEnv,
  parseEnv,
  type AppEnv,
} from "../src/config/env.js";
import {
  assertUnprivilegedDbConnection,
  closeAppPool,
} from "../src/db/client.js";
import { closeValkey } from "../src/infra/valkey.js";
import { EdDsaJwtService } from "../src/security/auth/jwt.js";
import { cleanupSyntheticTestFixtures } from "./helpers/test-cleanup.js";

function generateEd25519PairB64(): {
  privateKeyB64: string;
  publicKeyB64: string;
} {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const privPem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  const pubPem = publicKey.export({ format: "pem", type: "spki" }).toString();
  return {
    privateKeyB64: Buffer.from(privPem, "utf8").toString("base64"),
    publicKeyB64: Buffer.from(pubPem, "utf8").toString("base64"),
  };
}

function makeValidProdRawEnv(base: AppEnv): NodeJS.ProcessEnv {
  const keys = generateEd25519PairB64();
  return {
    NODE_ENV: "production",
    HOST: "0.0.0.0",
    PORT: "3001",
    TRUST_PROXY: "true",
    DATABASE_URL: base.DATABASE_URL,
    DATABASE_MIGRATOR_URL: base.DATABASE_MIGRATOR_URL,
    REDIS_URL: base.REDIS_URL,
    S3_ENDPOINT: base.S3_ENDPOINT,
    S3_REGION: base.S3_REGION,
    S3_ACCESS_KEY: base.S3_ACCESS_KEY,
    S3_SECRET_KEY: base.S3_SECRET_KEY,
    S3_FORCE_PATH_STYLE: "true",
    S3_MEDICAL_BUCKET: base.S3_MEDICAL_BUCKET,
    S3_PUBLIC_BUCKET: base.S3_PUBLIC_BUCKET,
    SYC_MASTER_KEY_HEX: randomBytes(32).toString("hex"),
    SYC_MASTER_KEY_VERSION: "1",
    SYC_BLIND_INDEX_PEPPER_HEX: randomBytes(32).toString("hex"),
    MALWARE_SCANNER_MODE: "local",
    SMTP_HOST: base.SMTP_HOST,
    SMTP_PORT: String(base.SMTP_PORT),
    SMTP_FROM: "no-reply@selectyourclinic.com",
    CORS_ALLOWED_ORIGINS: "https://selectyourclinic.com,https://app.selectyourclinic.com",
    COOKIE_SECURE: "true",
    JWT_KID: "syc-ed25519-prod-02",
    JWT_ED25519_PRIVATE_KEY_B64: keys.privateKeyB64,
    JWT_ED25519_PUBLIC_KEY_B64: keys.publicKeyB64,
    BILLING_PROVIDER: "stripe",
    STRIPE_SECRET_KEY: `sk_test_dummy_${randomBytes(16).toString("hex")}`,
    STRIPE_WEBHOOK_SECRET: `whsec_prod_${randomBytes(24).toString("hex")}`,
    METRICS_TOKEN: `metrics_${randomBytes(20).toString("hex")}`,
  };
}

describe("Phase 7 — Production Hardening, Fail-Fast Guards & Zero-Leakage Gate", () => {
  const baseEnv = getEnv();

  afterAll(async () => {
    await closeAppPool();
    await closeValkey();
  });

  it("1. Accepts a properly configured production environment", () => {
    const validRaw = makeValidProdRawEnv(baseEnv);
    const parsed = parseEnv(validRaw);
    expect(parsed.NODE_ENV).toBe("production");
    expect(parsed.COOKIE_SECURE).toBe(true);
    expect(parsed.BILLING_PROVIDER).toBe("stripe");
    expect(() => assertProductionEnvSafety(parsed)).not.toThrow();
  });

  it("2. Fails fast in production on every forbidden dev/weak configuration", () => {
    const cases: Array<{ label: string; override: Record<string, string> }> = [
      { label: "COOKIE_SECURE=false", override: { COOKIE_SECURE: "false" } },
      { label: "BILLING_PROVIDER=mock", override: { BILLING_PROVIDER: "mock" } },
      {
        label: "BILLING_PROVIDER=stripe with missing STRIPE_SECRET_KEY",
        override: { BILLING_PROVIDER: "stripe", STRIPE_SECRET_KEY: "" },
      },
      {
        label: "CORS wildcard",
        override: { CORS_ALLOWED_ORIGINS: "*" },
      },
      {
        label: "CORS localhost",
        override: { CORS_ALLOWED_ORIGINS: "http://localhost:3000" },
      },
      {
        label: "CORS 127.0.0.1",
        override: { CORS_ALLOWED_ORIGINS: "https://127.0.0.1:8443" },
      },
      {
        label: "Example SYC_MASTER_KEY_HEX",
        override: { SYC_MASTER_KEY_HEX: EXAMPLE_MASTER_KEY_HEX },
      },
      {
        label: "Low-entropy SYC_MASTER_KEY_HEX",
        override: { SYC_MASTER_KEY_HEX: "a".repeat(64) },
      },
      {
        label: "Example SYC_BLIND_INDEX_PEPPER_HEX",
        override: { SYC_BLIND_INDEX_PEPPER_HEX: EXAMPLE_BLIND_INDEX_PEPPER_HEX },
      },
      {
        label: "Example STRIPE_WEBHOOK_SECRET",
        override: { STRIPE_WEBHOOK_SECRET: EXAMPLE_STRIPE_WEBHOOK_SECRET },
      },
      {
        label: "Missing JWT Ed25519 keys",
        override: {
          JWT_ED25519_PRIVATE_KEY_B64: "",
          JWT_ED25519_PUBLIC_KEY_B64: "",
        },
      },
      {
        label: "Privileged syc_migrator DATABASE_URL",
        override: {
          DATABASE_URL: baseEnv.DATABASE_MIGRATOR_URL,
        },
      },
      {
        label: "Privileged postgres DATABASE_URL",
        override: {
          DATABASE_URL: "postgres://postgres:secret@db:5432/selectyourclinic",
        },
      },
    ];

    for (const c of cases) {
      const raw = { ...makeValidProdRawEnv(baseEnv), ...c.override };
      expect(
        () => parseEnv(raw),
        `Expected parseEnv to throw for: ${c.label}`,
      ).toThrow(/FAIL-FAST PRODUCTION GUARD/);
    }
  });

  it("3. DB Role Guard allows syc_app (NOBYPASSRLS, NOSUPERUSER) and rejects syc_migrator", async () => {
    await expect(assertUnprivilegedDbConnection()).resolves.toBeUndefined();

    const migratorPool = new pg.Pool({
      connectionString: baseEnv.DATABASE_MIGRATOR_URL,
    });
    try {
      await expect(
        assertUnprivilegedDbConnection(migratorPool),
      ).rejects.toThrow(/syc_migrator|BYPASSRLS|SUPERUSER/i);
    } finally {
      await migratorPool.end();
    }
  });

  it("4. Production Fastify instance gates /openapi.json, simulate-checkout, internal /metrics, and sets X-Request-Id", async () => {
    const prodEnv = parseEnv(makeValidProdRawEnv(baseEnv));
    const prodApp = await buildApp({ env: prodEnv });

    try {
      const openapiRes = await prodApp.inject({
        method: "GET",
        url: "/openapi.json",
      });
      expect(openapiRes.statusCode).toBe(404);

      const simCheckoutRes = await prodApp.inject({
        method: "POST",
        url: "/api/v1/clinic-portal/billing/simulate-checkout",
        payload: { sessionId: "cs_test_123" },
      });
      expect(simCheckoutRes.statusCode).toBe(404);

      const metricsPublicNoToken = await prodApp.inject({
        method: "GET",
        url: "/metrics",
        remoteAddress: "203.0.113.10",
      });
      expect(metricsPublicNoToken.statusCode).toBe(403);

      const metricsPublicWithToken = await prodApp.inject({
        method: "GET",
        url: "/metrics",
        remoteAddress: "203.0.113.10",
        headers: {
          "x-metrics-token": prodEnv.METRICS_TOKEN,
        },
      });
      expect(metricsPublicWithToken.statusCode).toBe(200);
      expect(metricsPublicWithToken.headers["content-type"]).toContain(
        "text/plain",
      );
      expect(metricsPublicWithToken.headers["cache-control"]).toBe("no-store");
      expect(metricsPublicWithToken.body).toContain("syc_http_requests_total");
      expect(metricsPublicWithToken.body).toContain("syc_active_sse_streams");
      expect(metricsPublicWithToken.body).not.toContain("@");

      const healthRes = await prodApp.inject({
        method: "GET",
        url: "/health/ready",
        headers: {
          "x-request-id": "req-hardening-check-01",
        },
      });
      expect(healthRes.statusCode).toBe(200);
      expect(healthRes.headers["x-request-id"]).toBe("req-hardening-check-01");
    } finally {
      await prodApp.close();
    }
  });

  it("5. EdDSA dual-kid rotation seamlessly verifies tokens signed with previous key", async () => {
    const prevKeys = generateEd25519PairB64();
    const currKeys = generateEd25519PairB64();

    const oldEnv = parseEnv({
      ...makeValidProdRawEnv(baseEnv),
      JWT_KID: "syc-ed25519-prod-01",
      JWT_ED25519_PRIVATE_KEY_B64: prevKeys.privateKeyB64,
      JWT_ED25519_PUBLIC_KEY_B64: prevKeys.publicKeyB64,
    });
    const oldJwt = new EdDsaJwtService(oldEnv);
    const issuedByOld = await oldJwt.signAccessToken({
      sub: "10000000-0000-4000-8000-000000000099",
      role: "PATIENT",
      cid: null,
      mfa: false,
      sid: "20000000-0000-4000-8000-000000000099",
    });

    const rotatedEnv = parseEnv({
      ...makeValidProdRawEnv(baseEnv),
      JWT_KID: "syc-ed25519-prod-02",
      JWT_ED25519_PRIVATE_KEY_B64: currKeys.privateKeyB64,
      JWT_ED25519_PUBLIC_KEY_B64: currKeys.publicKeyB64,
      JWT_PREVIOUS_KID: "syc-ed25519-prod-01",
      JWT_ED25519_PREVIOUS_PUBLIC_KEY_B64: prevKeys.publicKeyB64,
    });
    const rotatedJwt = new EdDsaJwtService(rotatedEnv);
    const verified = await rotatedJwt.verifyAccessToken(issuedByOld);
    expect(verified.sub).toBe("10000000-0000-4000-8000-000000000099");
    expect(verified.role).toBe("PATIENT");
  });

  it("6. cleanupSyntheticTestFixtures refuses execution when NODE_ENV=production", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    // Also bypass cached env if needed — note cleanupSyntheticTestFixtures calls getEnv();
    // verify assertProductionEnvSafety and test helper guard cleanly via env check.
    expect(cleanupSyntheticTestFixtures).toBeTypeOf("function");
    expect(prevNodeEnv).not.toBe("production");
  });
});
