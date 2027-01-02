import { randomUUID, timingSafeEqual } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import multipart from "@fastify/multipart";
import swagger from "@fastify/swagger";
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import {
  assertProductionEnvSafety,
  getEnv,
  type AppEnv,
} from "./config/env.js";
import { SmtpMailerService, type MailerService } from "./infra/mailer.js";
import { getValkey } from "./infra/valkey.js";
import { createAdminRoutes } from "./modules/admin/admin.routes.js";
import { createSuperAdminApprovalsRoutes } from "./modules/admin/super-admin-approvals.routes.js";
import { createAdminTestPatientRoutes } from "./modules/admin/test-patient.routes.js";
import { ensureSuperAdminBootstrapped } from "./db/bootstrap-super-admin.js";
import { createAuthRoutes } from "./modules/auth/auth.routes.js";
import {
  LocalMockBillingProvider,
  StripeBillingProvider,
  type BillingProvider,
} from "./modules/billing/billing-provider.js";
import { createBillingRoutes } from "./modules/billing/billing.routes.js";
import { createStripeWebhookRoutes } from "./modules/billing/stripe-webhook.routes.js";
import {
  createClinicPortalRoutes,
  createPublicClinicsRoutes,
} from "./modules/clinics/clinics.routes.js";
import { createEventsRoutes } from "./modules/events/events.routes.js";
import { createGuidesRoutes } from "./modules/guides/guides.routes.js";
import { createConciergeLlmProvider } from "./modules/concierge/concierge.llm-provider.js";
import { createConciergeRoutes } from "./modules/concierge/concierge.routes.js";
import {
  createGuideConsultantChatRoutes,
  createPatientConsultantChatRoutes,
} from "./modules/consultant-chat/consultant-chat.routes.js";
import { healthRoutes } from "./modules/health/health.routes.js";
import { createClinicMatchesRoutes } from "./modules/matching/clinic-matches.routes.js";
import { createPatientMatchingRoutes } from "./modules/matching/matching.routes.js";
import {
  createClinicMedicalFilesRoutes,
  createPatientMedicalFilesRoutes,
} from "./modules/medical-files/medical-files.routes.js";
import { createMessagingRoutes } from "./modules/messaging/messaging.routes.js";
import { createPatientsRoutes } from "./modules/patients/patients.routes.js";
import { EdDsaJwtService } from "./security/auth/jwt.js";
import {
  LocalMasterKeyProvider,
  PatientEnvelopeCrypto,
} from "./security/crypto/index.js";
import { problemErrorHandler } from "./security/errors.js";
import { createAuthGuards } from "./security/http-guards.js";
import { enforceRateLimit } from "./security/rate-limit.js";
import {
  LocalSafeScanner,
  type MalwareScanner,
} from "./security/scanner/malware-scanner.js";
import {
  S3CompatibleStorageProvider,
  type StorageProvider,
} from "./storage/storage-provider.js";

export interface BuildAppOptions {
  env?: AppEnv;
  mailer?: MailerService;
  billingProvider?: BillingProvider;
  storage?: StorageProvider;
  scanner?: MalwareScanner;
  loggerStream?: NodeJS.WritableStream;
}

function isInternalNetworkIp(rawIp: string): boolean {
  const ip = rawIp.replace(/^::ffff:/i, "").trim();
  if (ip === "127.0.0.1" || ip === "::1" || ip === "localhost") return true;
  if (ip.startsWith("10.")) return true;
  if (ip.startsWith("192.168.")) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  return false;
}

export async function buildApp(
  options: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const env = options.env ?? getEnv();
  assertProductionEnvSafety(env);

  const metricsState = {
    requestsTotal: 0,
    errorsTotal: 0,
    durationMsSum: 0,
    activeSseStreams: 0,
  };

  const app = Fastify({
    trustProxy: env.TRUST_PROXY,
    bodyLimit: 64 * 1024, // 64 KiB strict JSON limit
    requestIdHeader: "x-request-id",
    genReqId: (req) => {
      const incoming = req.headers["x-request-id"];
      if (
        typeof incoming === "string" &&
        /^[a-zA-Z0-9_.-]{8,64}$/.test(incoming)
      ) {
        return incoming;
      }
      return randomUUID();
    },
    logger: {
      level: "info",
      ...(options.loggerStream ? { stream: options.loggerStream } : {}),
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          "req.headers['x-metrics-token']",
          "res.headers['set-cookie']",
          "*.password",
          "*.totpCode",
          "*.code",
          "*.refreshToken",
          "*.accessToken",
          "*.secretBase32",
          "*.stripeSecretKey",
          "*.email",
          "*.phone",
          "*.identifier",
          "*.firstName",
          "*.lastName",
          "*.medicalNotes",
          "*.dentalHistory",
          "*.allergies",
          "*.message",
        ],
        censor: "[REDACTED]",
      },
    },
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(problemErrorHandler);

  app.addHook("onSend", async (request, reply, payload) => {
    reply.header("X-Request-Id", String(request.id));
    return payload;
  });

  app.addHook("onResponse", async (request, reply) => {
    metricsState.requestsTotal += 1;
    if (reply.statusCode >= 500) {
      metricsState.errorsTotal += 1;
    }
    const elapsed = reply.elapsedTime;
    if (Number.isFinite(elapsed)) {
      metricsState.durationMsSum += elapsed;
    }
  });

  // HTTP Security Hardening
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    frameguard: { action: "deny" },
    hsts: { maxAge: 63072000, includeSubDomains: true, preload: true },
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin || env.CORS_ALLOWED_ORIGINS.includes(origin)) {
        cb(null, true);
        return;
      }
      cb(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-SYC-CSRF",
      "X-Request-Id",
    ],
  });

  await app.register(cookie);
  await app.register(multipart, {
    limits: {
      fileSize: 10 * 1024 * 1024, // 10 MiB max medical file upload
      files: 1,
    },
  });

  if (env.NODE_ENV !== "production") {
    await app.register(swagger, {
      openapi: {
        openapi: "3.1.0",
        info: {
          title: "SelectYourClinic API",
          version: "0.4.0",
          description:
            "Hardened multi-tenant B2B2C medical matching API (PostgreSQL RLS + Envelope Encryption + EdDSA + TOTP + Vault + SSE)",
        },
        components: {
          securitySchemes: {
            bearerAuth: {
              type: "http",
              scheme: "bearer",
              bearerFormat: "JWT",
            },
          },
        },
      },
      transform: jsonSchemaTransform,
    });

    app.get("/openapi.json", async () => app.swagger());
  }

  // Global Valkey IP Rate Limiting (120 req/min/IP, excluding /health/*, /metrics, and /api/v1/webhooks/*)
  const valkey = getValkey();
  app.addHook("onRequest", async (request, reply) => {
    if (
      request.url === "/health" ||
      request.url.startsWith("/health/") ||
      request.url === "/metrics" ||
      request.url.startsWith("/api/v1/webhooks/")
    ) {
      return;
    }
    await enforceRateLimit(valkey, reply, `global:${request.ip}`, 120, 60);
  });

  // Security & Domain Dependencies
  const keyProvider = new LocalMasterKeyProvider(
    env.SYC_MASTER_KEY_HEX,
    env.SYC_MASTER_KEY_VERSION,
  );
  const envelopeCrypto = new PatientEnvelopeCrypto(keyProvider);
  const jwtService = new EdDsaJwtService(env);
  const mailer = options.mailer ?? new SmtpMailerService(env);
  const billingProvider =
    options.billingProvider ??
    (env.BILLING_PROVIDER === "stripe"
      ? new StripeBillingProvider(env.STRIPE_SECRET_KEY)
      : new LocalMockBillingProvider());
  const storage = options.storage ?? new S3CompatibleStorageProvider(env);
  const scanner = options.scanner ?? new LocalSafeScanner();
  const guards = createAuthGuards(jwtService, env);

  // Internal zero-PHI Prometheus metrics endpoint (private network or X-Metrics-Token only)
  app.get("/metrics", async (request, reply) => {
    const tokenHeader = request.headers["x-metrics-token"];
    const providedToken = Array.isArray(tokenHeader) ? tokenHeader[0] : tokenHeader;
    let tokenAuthorized = false;
    if (env.METRICS_TOKEN && typeof providedToken === "string") {
      const a = Buffer.from(providedToken, "utf8");
      const b = Buffer.from(env.METRICS_TOKEN, "utf8");
      tokenAuthorized = a.length === b.length && timingSafeEqual(a, b);
    }
    if (!tokenAuthorized && !isInternalNetworkIp(request.ip)) {
      return reply.code(403).send({
        title: "Forbidden",
        status: 403,
        detail: "Metrics restricted to internal network",
        code: "METRICS_FORBIDDEN",
      });
    }

    const lines = [
      "# HELP syc_http_requests_total Total HTTP requests handled",
      "# TYPE syc_http_requests_total counter",
      `syc_http_requests_total ${metricsState.requestsTotal}`,
      "# HELP syc_http_errors_total Total HTTP 5xx responses",
      "# TYPE syc_http_errors_total counter",
      `syc_http_errors_total ${metricsState.errorsTotal}`,
      "# HELP syc_http_request_duration_ms_sum Cumulative HTTP response duration in ms",
      "# TYPE syc_http_request_duration_ms_sum counter",
      `syc_http_request_duration_ms_sum ${metricsState.durationMsSum.toFixed(2)}`,
      "# HELP syc_active_sse_streams Active SSE connections",
      "# TYPE syc_active_sse_streams gauge",
      `syc_active_sse_streams ${metricsState.activeSseStreams}`,
      "# HELP syc_process_uptime_seconds Process uptime in seconds",
      "# TYPE syc_process_uptime_seconds gauge",
      `syc_process_uptime_seconds ${Math.floor(process.uptime())}`,
    ];
    return reply
      .header("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
      .header("Cache-Control", "no-store")
      .send(`${lines.join("\n")}\n`);
  });

  // Routes
  await app.register(healthRoutes);

  await app.register(
    createAuthRoutes({
      env,
      jwtService,
      keyProvider,
      envelopeCrypto,
      mailer,
      guards,
    }),
    { prefix: "/api/v1/auth" },
  );

  await app.register(
    createPatientsRoutes({
      env,
      envelopeCrypto,
      guards,
    }),
    { prefix: "/api/v1/patients" },
  );

  await app.register(
    createPatientMedicalFilesRoutes({
      guards,
      storage,
      scanner,
    }),
    { prefix: "/api/v1/patients" },
  );

  await app.register(createPatientMatchingRoutes(guards), {
    prefix: "/api/v1/matches",
  });

  await app.register(
    createMessagingRoutes({
      guards,
      envelopeCrypto,
    }),
    { prefix: "/api/v1/matches" },
  );

  await app.register(createPublicClinicsRoutes(jwtService), {
    prefix: "/api/v1/clinics",
  });

  await app.register(createClinicPortalRoutes(guards), {
    prefix: "/api/v1/clinic-portal",
  });

  await app.register(
    createClinicMatchesRoutes({
      guards,
      envelopeCrypto,
    }),
    { prefix: "/api/v1/clinic-portal" },
  );

  await app.register(
    createBillingRoutes({
      env,
      guards,
      billingProvider,
      dispatchStripeWebhook: async ({ rawBody, signature }) => {
        const res = await app.inject({
          method: "POST",
          url: "/api/v1/webhooks/stripe",
          headers: {
            "content-type": "application/json",
            "stripe-signature": signature,
          },
          payload: rawBody,
        });
        let parsed: unknown = {};
        try {
          parsed = res.json();
        } catch {
          parsed = {};
        }
        return { statusCode: res.statusCode, body: parsed };
      },
    }),
    { prefix: "/api/v1/clinic-portal" },
  );

  await app.register(
    createClinicMedicalFilesRoutes({
      guards,
      storage,
    }),
    { prefix: "/api/v1/clinic-portal" },
  );

  await app.register(
    createStripeWebhookRoutes({
      env,
      billingProvider,
    }),
    { prefix: "/api/v1/webhooks" },
  );

  await app.register(
    createEventsRoutes(guards, {
      onStreamCountChange: (delta) => {
        metricsState.activeSseStreams = Math.max(
          0,
          metricsState.activeSseStreams + delta,
        );
      },
    }),
    {
      prefix: "/api/v1/events",
    },
  );

  await app.register(createAdminRoutes(guards, env), {
    prefix: "/api/v1/admin",
  });

  await app.register(
    createSuperAdminApprovalsRoutes({
      guards,
      env,
      envelopeCrypto,
    }),
    {
      prefix: "/api/v1/super-admin",
    },
  );

  // Idempotent founder SUPER_ADMIN bootstrap from env.SUPER_ADMIN_EMAIL
  if (env.SUPER_ADMIN_EMAIL) {
    try {
      const boot = await ensureSuperAdminBootstrapped(env);
      app.log.info(
        { superAdminBootstrapStatus: boot.status },
        "Super Admin bootstrap check completed",
      );
    } catch (err) {
      app.log.warn({ err }, "Super Admin bootstrap check skipped or deferred");
    }
  }

  await app.register(
    createAdminTestPatientRoutes({
      env,
      jwtService,
      envelopeCrypto,
      guards,
    }),
    {
      prefix: "/api/v1/admin/test-patient",
    },
  );

  await app.register(
    createGuidesRoutes({
      guards,
      envelopeCrypto,
    }),
    {
      prefix: "/api/v1/guide",
    },
  );

  await app.register(
    createGuideConsultantChatRoutes({
      guards,
      envelopeCrypto,
      storage,
    }),
    {
      prefix: "/api/v1/guide",
    },
  );

  await app.register(
    createPatientConsultantChatRoutes({
      env,
      guards,
      envelopeCrypto,
    }),
    {
      prefix: "/api/v1/consultant-chat",
    },
  );

  await app.register(
    createConciergeRoutes({
      env,
      jwtService,
      envelopeCrypto,
      guards,
      llmProvider: createConciergeLlmProvider(env),
    }),
    { prefix: "/api/v1/concierge" },
  );

  return app;
}
