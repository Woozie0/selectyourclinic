import { config as loadDotenv } from "dotenv";
import { existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = dirname(fileURLToPath(import.meta.url));
const candidateEnvPaths = [
  resolve(process.cwd(), ".env"),
  resolve(process.cwd(), "../../.env"),
  resolve(__dirname, "../../../../.env"),
];

for (const envPath of candidateEnvPaths) {
  if (existsSync(envPath)) {
    loadDotenv({ path: envPath });
    break;
  }
}

export const EXAMPLE_MASTER_KEY_HEX =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
export const EXAMPLE_BLIND_INDEX_PEPPER_HEX =
  "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
export const EXAMPLE_STRIPE_WEBHOOK_SECRET =
  "whsec_syc_local_dev_secret_2026";

const EnvSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().positive().default(3001),
  TRUST_PROXY: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  DATABASE_URL: z.string().min(1),
  DATABASE_URL_UNPOOLED: z.string().optional().default(""),
  DATABASE_MIGRATOR_URL: z.string().optional().default(""),
  REDIS_URL: z.string().min(1),
  S3_ENDPOINT: z.string().url(),
  S3_REGION: z.string().default("eu-central-1"),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
  S3_FORCE_PATH_STYLE: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  S3_MEDICAL_BUCKET: z.string().default("syc-medical-vault"),
  S3_PUBLIC_BUCKET: z.string().default("syc-public-media"),
  SYC_MASTER_KEY_HEX: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "Must be a 64-char hex 256-bit key"),
  SYC_MASTER_KEY_VERSION: z.coerce.number().int().positive().default(1),
  SYC_BLIND_INDEX_PEPPER_HEX: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "Must be a 64-char hex 256-bit pepper"),
  MALWARE_SCANNER_MODE: z.enum(["local", "clamav"]).default("local"),
  SMTP_HOST: z.string().optional().default(""),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),
  SMTP_USER: z.string().optional().default(""),
  SMTP_PASS: z.string().optional().default(""),
  SMTP_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  SMTP_FROM: z.string().email().default("no-reply@selectyourclinic.local"),
  CORS_ALLOWED_ORIGINS: z
    .string()
    .default("http://localhost:3000")
    .transform((v) =>
      v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  JWT_KID: z.string().default("syc-ed25519-2026-01"),
  JWT_ED25519_PRIVATE_KEY_B64: z.string().optional().default(""),
  JWT_ED25519_PUBLIC_KEY_B64: z.string().optional().default(""),
  JWT_PREVIOUS_KID: z.string().optional().default(""),
  JWT_ED25519_PREVIOUS_PUBLIC_KEY_B64: z.string().optional().default(""),
  BILLING_PROVIDER: z.enum(["mock", "stripe"]).default("mock"),
  STRIPE_SECRET_KEY: z.string().optional().default(""),
  STRIPE_WEBHOOK_SECRET: z
    .string()
    .min(1)
    .default(EXAMPLE_STRIPE_WEBHOOK_SECRET),
  METRICS_TOKEN: z.string().optional().default(""),
  CONCIERGE_LLM_BASE_URL: z.string().optional().default(""),
  CONCIERGE_LLM_MODEL: z.string().optional().default(""),
  CONCIERGE_LLM_API_KEY: z.string().optional().default(""),
  CONCIERGE_LLM_TIMEOUT_MS: z.coerce.number().int().min(500).max(15000).default(3800),
  TEST_CONSULTANT_PHONE: z.string().optional().default("+905061763118"),
  TEST_CONSULTANT_NAME: z
    .string()
    .optional()
    .default("SelectYourClinic Dental Consultant"),
  GOOGLE_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(""),
  GOOGLE_REDIRECT_URI: z.string().optional().default(""),
  SUPER_ADMIN_EMAIL: z
    .string()
    .optional()
    .default("")
    .transform((v) => v.trim().toLowerCase()),
  ADMIN_EMAILS: z
    .string()
    .default("")
    .transform((v) =>
      v
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    ),
  ADMIN_PHONES: z
    .string()
    .default("")
    .transform((v) =>
      v
        .split(",")
        .map((s) => s.trim().replace(/[\s()-]/g, ""))
        .filter(Boolean),
    ),
});

export type AppEnv = z.infer<typeof EnvSchema>;

function hasReasonableEntropy(value: string, minUniqueChars = 10): boolean {
  const uniqueChars = new Set(value.toLowerCase()).size;
  return uniqueChars >= minUniqueChars;
}

/**
 * Fail-fast production configuration validator.
 * Refuses boot if any development secret, insecure cookie, mock billing adapter,
 * wildcard/localhost CORS origin, or privileged database credential is used.
 */
export function assertProductionEnvSafety(env: AppEnv): void {
  if (env.NODE_ENV !== "production") return;

  const violations: string[] = [];

  if (env.COOKIE_SECURE !== true) {
    violations.push("COOKIE_SECURE must be true in production");
  }

  if (
    env.SYC_MASTER_KEY_HEX.toLowerCase() === EXAMPLE_MASTER_KEY_HEX ||
    !hasReasonableEntropy(env.SYC_MASTER_KEY_HEX, 10)
  ) {
    violations.push(
      "SYC_MASTER_KEY_HEX must be a strong 256-bit secret distinct from .env.example",
    );
  }

  if (
    env.SYC_BLIND_INDEX_PEPPER_HEX.toLowerCase() ===
      EXAMPLE_BLIND_INDEX_PEPPER_HEX ||
    env.SYC_BLIND_INDEX_PEPPER_HEX.toLowerCase() ===
      env.SYC_MASTER_KEY_HEX.toLowerCase() ||
    !hasReasonableEntropy(env.SYC_BLIND_INDEX_PEPPER_HEX, 10)
  ) {
    violations.push(
      "SYC_BLIND_INDEX_PEPPER_HEX must be a strong 256-bit secret distinct from SYC_MASTER_KEY_HEX and .env.example",
    );
  }

  const jwtPrivBytes = Buffer.from(
    env.JWT_ED25519_PRIVATE_KEY_B64 || "",
    "base64",
  ).length;
  const jwtPubBytes = Buffer.from(
    env.JWT_ED25519_PUBLIC_KEY_B64 || "",
    "base64",
  ).length;
  if (
    !env.JWT_ED25519_PRIVATE_KEY_B64 ||
    !env.JWT_ED25519_PUBLIC_KEY_B64 ||
    jwtPrivBytes < 32 ||
    jwtPubBytes < 32
  ) {
    violations.push(
      "JWT_ED25519_PRIVATE_KEY_B64 and JWT_ED25519_PUBLIC_KEY_B64 (>= 32 bytes decoded) are required in production",
    );
  }

  if (
    !env.STRIPE_WEBHOOK_SECRET ||
    env.STRIPE_WEBHOOK_SECRET === EXAMPLE_STRIPE_WEBHOOK_SECRET ||
    env.STRIPE_WEBHOOK_SECRET.length < 32
  ) {
    violations.push(
      "STRIPE_WEBHOOK_SECRET must be >= 32 chars and distinct from .env.example in production",
    );
  }

  if (env.BILLING_PROVIDER === "mock") {
    violations.push("BILLING_PROVIDER=mock is strictly forbidden in production");
  } else if (!env.STRIPE_SECRET_KEY || env.STRIPE_SECRET_KEY.length < 24) {
    violations.push(
      "STRIPE_SECRET_KEY is required when BILLING_PROVIDER=stripe in production",
    );
  }

  if (env.CORS_ALLOWED_ORIGINS.length === 0) {
    violations.push("CORS_ALLOWED_ORIGINS cannot be empty in production");
  }
  for (const origin of env.CORS_ALLOWED_ORIGINS) {
    const lower = origin.toLowerCase();
    if (
      lower === "*" ||
      lower.includes("*") ||
      lower.includes("localhost") ||
      lower.includes("127.0.0.1")
    ) {
      violations.push(
        `CORS_ALLOWED_ORIGINS contains forbidden wildcard/localhost origin: ${origin}`,
      );
    }
  }

  let dbUser = "";
  try {
    dbUser = decodeURIComponent(new URL(env.DATABASE_URL).username).toLowerCase();
  } catch {
    violations.push("DATABASE_URL must be a valid PostgreSQL connection URL in production");
  }
  if (dbUser === "syc_migrator" || dbUser === "postgres" || dbUser === "root") {
    violations.push(
      "DATABASE_URL must connect as unprivileged syc_app (never syc_migrator or postgres) in production",
    );
  }

  if (violations.length > 0) {
    throw new Error(
      `[FAIL-FAST PRODUCTION GUARD] Refusing to start with unsafe production configuration:\n- ${violations.join("\n- ")}`,
    );
  }
}

export function parseEnv(rawEnv: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = EnvSchema.parse(rawEnv);
  assertProductionEnvSafety(parsed);
  return parsed;
}

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    cachedEnv = parseEnv(process.env);
  }
  return cachedEnv;
}
