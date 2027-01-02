import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { and, eq, or } from "drizzle-orm";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import type { UserRole } from "@syc/shared-types";
import type { AppEnv } from "../../config/env.js";
import { withDbContext } from "../../db/client.js";
import {
  clinicMembers,
  patientProfiles,
  userSessions,
  userTotpSecrets,
  users,
} from "../../db/schema.js";
import type { MailerService } from "../../infra/mailer.js";
import { getValkey } from "../../infra/valkey.js";
import {
  buildOtpAuthUri,
  generateBackupCodes,
  generateTotpSecretBase32,
  verifyTotpWithReplayGuard,
} from "../../security/auth/totp.js";
import type { EdDsaJwtService } from "../../security/auth/jwt.js";
import {
  hashPassword,
  verifyDummyPassword,
  verifyPassword,
} from "../../security/auth/password.js";
import {
  normalizePhoneE164,
  parseLoginIdentifier,
} from "../../security/auth/phone.js";
import {
  computeBlindIndex,
  PatientDataShreddedError,
  type KeyProvider,
  type PatientEnvelopeCrypto,
} from "../../security/crypto/index.js";
import {
  ConflictError,
  ForbiddenError,
  TooManyRequestsError,
  UnauthorizedError,
} from "../../security/errors.js";
import type { createAuthGuards } from "../../security/http-guards.js";
import {
  clearLoginFailures,
  enforceRateLimit,
  isAccountLocked,
  recordLoginFailure,
} from "../../security/rate-limit.js";
import { writeAuditLog, writeSystemAuditLog } from "../audit/audit.service.js";
import {
  buildUserTelemetryUpdate,
  extractClientMetadata,
} from "../../services/clientMetadata.js";
import { emitAdminEvent } from "../../services/adminRealtime.js";

const REFRESH_TTL_SECONDS = 7 * 24 * 3600; // 7 days
const GOOGLE_OAUTH_STATE_TTL_SECONDS = 600; // 10 minutes
const GOOGLE_JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
);

function sanitizeNextPath(raw: string | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) {
    return "/discover";
  }
  return raw;
}

function resolveAllowedPublicOrigin(
  headerValue: string | string[] | undefined,
  env: AppEnv,
): string {
  const candidate = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (candidate) {
    const normalized = candidate.trim().replace(/\/+$/, "");
    if (env.CORS_ALLOWED_ORIGINS.includes(normalized)) {
      return normalized;
    }
  }
  return env.CORS_ALLOWED_ORIGINS[0] ?? "http://localhost:3000";
}

function splitGoogleName(
  givenName: unknown,
  familyName: unknown,
  fullName: unknown,
): { firstName: string; lastName: string } {
  const g = typeof givenName === "string" ? givenName.trim() : "";
  const f = typeof familyName === "string" ? familyName.trim() : "";
  if (g.length >= 2 && f.length >= 2) {
    return { firstName: g.slice(0, 80), lastName: f.slice(0, 80) };
  }
  const full = typeof fullName === "string" ? fullName.trim() : "";
  const parts = full.split(/\s+/).filter(Boolean);
  const first = (g || parts[0] || "Patient").slice(0, 80);
  const last = (f || parts.slice(1).join(" ") || "Member").slice(0, 80);
  return {
    firstName: first.length >= 2 ? first : "Patient",
    lastName: last.length >= 2 ? last : "Member",
  };
}

const PRIVILEGED_ROLES: ReadonlySet<UserRole> = new Set([
  "CLINIC_ADMIN",
  "CLINIC_STAFF",
  "PATIENT_GUIDE",
  "PLATFORM_ADMIN",
  "SUPER_ADMIN",
]);

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function generateOpaqueRefreshToken(): string {
  return randomBytes(32).toString("base64url"); // 256-bit CSPRNG token
}

function getRefreshCookieConfig(env: AppEnv) {
  return {
    name: env.COOKIE_SECURE ? "__Host-syc_refresh" : "syc_refresh",
    path: env.COOKIE_SECURE ? "/" : "/api/v1/auth",
    secure: env.COOKIE_SECURE,
  };
}

function setRefreshCookie(
  reply: {
    setCookie: (
      name: string,
      value: string,
      opts: Record<string, unknown>,
    ) => void;
  },
  env: AppEnv,
  token: string,
) {
  const cfg = getRefreshCookieConfig(env);
  reply.setCookie(cfg.name, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: cfg.secure,
    path: cfg.path,
    maxAge: REFRESH_TTL_SECONDS,
  });
  // Non-HttpOnly hint cookie so AuthProvider hydrates immediately after OAuth redirects
  reply.setCookie("syc_has_session", "1", {
    httpOnly: false,
    sameSite: "lax",
    secure: cfg.secure,
    path: "/",
    maxAge: REFRESH_TTL_SECONDS,
  });
}

function clearRefreshCookie(
  reply: {
    clearCookie: (name: string, opts: Record<string, unknown>) => void;
  },
  env: AppEnv,
) {
  const cfg = getRefreshCookieConfig(env);
  reply.clearCookie(cfg.name, {
    httpOnly: true,
    sameSite: "strict",
    secure: cfg.secure,
    path: cfg.path,
  });
  reply.clearCookie("syc_has_session", {
    httpOnly: false,
    sameSite: "lax",
    secure: cfg.secure,
    path: "/",
  });
}

export interface AuthPluginDeps {
  env: AppEnv;
  jwtService: EdDsaJwtService;
  keyProvider: KeyProvider;
  envelopeCrypto: PatientEnvelopeCrypto;
  mailer: MailerService;
  guards: ReturnType<typeof createAuthGuards>;
}

const AuthUserSummarySchema = z.object({
  id: z.string().uuid(),
  role: z.enum([
    "PATIENT",
    "CLINIC_ADMIN",
    "CLINIC_STAFF",
    "PATIENT_GUIDE",
    "PLATFORM_ADMIN",
    "SUPER_ADMIN",
  ]),
  clinicId: z.string().uuid().nullable(),
  mfaRequired: z.boolean(),
  mfaEnrolled: z.boolean(),
  mfaVerified: z.boolean(),
  email: z.string().nullable(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  phone: z.string().nullable(),
  emailNotificationsOptIn: z.boolean(),
  shouldPromptForEmail: z.boolean(),
  isAdminPreview: z.boolean().default(false),
  caseReference: z.string().nullable().default(null),
});

async function resolveAccountIdentitySummary(
  userId: string,
  role: UserRole,
  emailNormalized: string | null,
  envelopeCrypto: PatientEnvelopeCrypto,
  isTestAccount = false,
): Promise<{
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  emailNotificationsOptIn: boolean;
  shouldPromptForEmail: boolean;
  caseReference: string | null;
}> {
  if (role !== "PATIENT") {
    return {
      email: emailNormalized,
      firstName: null,
      lastName: null,
      phone: null,
      emailNotificationsOptIn: false,
      shouldPromptForEmail: false,
      caseReference: null,
    };
  }

  return withDbContext({ userId, role: "PATIENT" }, async (tx) => {
    const [profile] = await tx
      .select()
      .from(patientProfiles)
      .where(eq(patientProfiles.userId, userId))
      .limit(1);

    if (!profile || profile.deletedAt !== null) {
      return {
        email: emailNormalized,
        firstName: null,
        lastName: null,
        phone: null,
        emailNotificationsOptIn: false,
        shouldPromptForEmail: false,
        caseReference: null,
      };
    }

    let firstName: string | null = null;
    let lastName: string | null = null;
    let phone: string | null = null;
    try {
      const phi = await envelopeCrypto.decryptPhi(tx, profile.id, profile);
      firstName = phi.firstName;
      lastName = phi.lastName;
      phone = phi.phone;
    } catch (err) {
      if (!(err instanceof PatientDataShreddedError)) {
        throw err;
      }
    }

    const prefix = isTestAccount ? "SYCT" : "SYC";
    const caseReference = `${prefix}-${profile.id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;

    return {
      email: emailNormalized,
      firstName,
      lastName,
      phone,
      emailNotificationsOptIn: profile.emailNotificationsOptIn,
      shouldPromptForEmail:
        !isTestAccount &&
        emailNormalized === null &&
        profile.emailPromptDismissedAt === null,
      caseReference,
    };
  });
}

export function createAuthRoutes(deps: AuthPluginDeps): FastifyPluginAsyncZod {
  return async (app) => {
    const valkey = getValkey();
    const cookieCfg = getRefreshCookieConfig(deps.env);

    // -------------------------------------------------------------------------
    // POST /api/v1/auth/register-patient
    // -------------------------------------------------------------------------
    app.post(
      "/register-patient",
      {
        schema: {
          tags: ["Auth"],
          summary:
            "Register a free phone-first patient account (min 6-char password, optional email, Envelope-Encrypted PHI)",
          body: z.object({
            firstName: z.string().trim().min(2).max(100),
            lastName: z.string().trim().min(2).max(100),
            phone: z
              .string()
              .min(7)
              .max(30)
              .transform((raw, ctx) => {
                const normalized = normalizePhoneE164(raw);
                if (!normalized) {
                  ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message:
                      "A valid international E.164 phone number is required (e.g. +33612345678)",
                  });
                  return z.NEVER;
                }
                return normalized;
              }),
            password: z.string().min(6).max(128),
            email: z
              .string({ required_error: "A valid email address is required" })
              .trim()
              .toLowerCase()
              .email("Enter a valid email address")
              .max(254),
            preferredLocale: z.enum(["en", "fr", "de", "tr"]).default("en"),
            countryCode: z.string().length(2).toUpperCase().default("DE"),
            ageConfirmed18Plus: z.boolean().default(true),
            privacyConsentAccepted: z.boolean().default(true),
            marketingOptIn: z.boolean().default(false),
          }),
          response: {
            201: z.object({
              accessToken: z.string(),
              user: AuthUserSummarySchema,
            }),
          },
        },
      },
      async (request, reply) => {
        await enforceRateLimit(valkey, reply, `register:${request.ip}`, 10, 60);

        if (
          request.body.ageConfirmed18Plus === false ||
          request.body.privacyConsentAccepted === false
        ) {
          throw new ForbiddenError(
            "You must confirm you are 18 or over and accept the Privacy Policy to create an account.",
            "CONSENT_REQUIRED",
          );
        }

        const firstName = request.body.firstName.trim();
        const lastName = request.body.lastName.trim();
        const phoneNormalized = request.body.phone;
        const phoneBlindIdx = computeBlindIndex(
          phoneNormalized,
          deps.env.SYC_BLIND_INDEX_PEPPER_HEX,
        );

        let emailNormalized = request.body.email
          ? request.body.email.trim().toLowerCase()
          : null;

        const isAdminRegistration =
          deps.env.ADMIN_PHONES.includes(phoneNormalized) ||
          (emailNormalized !== null &&
            deps.env.ADMIN_EMAILS.includes(emailNormalized));
        const assignedRole: UserRole = isAdminRegistration
          ? "PLATFORM_ADMIN"
          : "PATIENT";

        // Satisfy users_role_identity_chk: privileged roles must have a non-null email
        if (isAdminRegistration && !emailNormalized && deps.env.ADMIN_EMAILS[0]) {
          emailNormalized = deps.env.ADMIN_EMAILS[0];
        }

        const emailBlindIdx = emailNormalized
          ? computeBlindIndex(
              emailNormalized,
              deps.env.SYC_BLIND_INDEX_PEPPER_HEX,
            )
          : null;

        const passwordHash = await hashPassword(request.body.password);

        const userId = randomUUID();
        const patientProfileId = randomUUID();
        const sessionId = randomUUID();
        const familyId = randomUUID();
        const rawRefreshToken = generateOpaqueRefreshToken();
        const refreshTokenHash = sha256Hex(rawRefreshToken);

        const { plaintextKey: dek, wrapped } =
          await deps.envelopeCrypto.generateWrappedForPatient(patientProfileId);
        const encryptedPhi = deps.envelopeCrypto.encryptPhiWithDek(
          patientProfileId,
          dek,
          {
            firstName,
            lastName,
            phone: phoneNormalized,
          },
        );
        dek.fill(0);

        const created = await withDbContext(
          { userId, role: assignedRole },
          async (tx) => {
            const existingPhone = await tx
              .select({ id: users.id })
              .from(users)
              .where(eq(users.phoneBlindIdx, phoneBlindIdx))
              .limit(1);

            if (existingPhone[0]) {
              throw new ConflictError(
                "An account with this phone number already exists",
                "PHONE_ALREADY_REGISTERED",
              );
            }

            const existingEmail = await tx
              .select({ id: users.id })
              .from(users)
              .where(
                or(
                  eq(users.emailBlindIdx, emailBlindIdx!),
                  eq(users.emailNormalized, emailNormalized!),
                ),
              )
              .limit(1);

            if (existingEmail[0]) {
              throw new ConflictError(
                "An account with this email address already exists",
                "EMAIL_ALREADY_REGISTERED",
              );
            }

            const telemetry = buildUserTelemetryUpdate(
              extractClientMetadata(request),
            );
            await tx.insert(users).values({
              id: userId,
              role: assignedRole,
              emailNormalized,
              emailBlindIdx,
              phoneBlindIdx,
              passwordHash,
              isActive: true,
              ...telemetry,
            });

            await tx.insert(patientProfiles).values({
              id: patientProfileId,
              userId,
              ...encryptedPhi,
              phoneBlindIdx,
              preferredLocale: request.body.preferredLocale,
              countryCode: request.body.countryCode,
              emailNotificationsOptIn: Boolean(request.body.marketingOptIn),
              emailPromptDismissedAt: null,
            });

            await deps.envelopeCrypto.saveWrappedPatientKey(
              tx,
              patientProfileId,
              wrapped,
            );

            await tx.insert(userSessions).values({
              id: sessionId,
              userId,
              refreshTokenHash,
              familyId,
              mfaVerified: false,
              expiresAt: new Date(Date.now() + REFRESH_TTL_SECONDS * 1000),
            });

            await writeAuditLog(tx, {
              actorUserId: userId,
              actorRole: "PATIENT",
              action: "PATIENT_REGISTERED",
              resourceType: "patient_profile",
              resourceId: patientProfileId,
              metadata: {
                hasEmail: emailNormalized !== null,
                ageConfirmed18Plus: true,
                privacyConsentAccepted: true,
                marketingOptIn: Boolean(request.body.marketingOptIn),
                consentPolicyVersion: "2026-01",
              },
            });

            return { userId };
          },
        );

        emitAdminEvent({ audience: "ALL_ADMINS", type: "users_updated" });

        if (emailNormalized) {
          await deps.mailer
            .sendWelcomeEmail({
              to: emailNormalized,
              firstName,
              locale: request.body.preferredLocale,
            })
            .catch((err) => {
              request.log.warn(
                { err },
                "Welcome email delivery failed (non-blocking)",
              );
            });
        }

        const accessToken = await deps.jwtService.signAccessToken({
          sub: created.userId,
          role: assignedRole,
          cid: null,
          mfa: false,
          sid: sessionId,
        });

        setRefreshCookie(reply, deps.env, rawRefreshToken);

        return reply.code(201).send({
          accessToken,
          user: {
            id: created.userId,
            role: assignedRole,
            clinicId: null,
            mfaRequired: PRIVILEGED_ROLES.has(assignedRole),
            mfaEnrolled: false,
            mfaVerified: false,
            email: emailNormalized,
            firstName,
            lastName,
            phone: phoneNormalized,
            emailNotificationsOptIn: false,
            shouldPromptForEmail:
              assignedRole === "PATIENT" && emailNormalized === null,
            isAdminPreview: false,
            caseReference:
              assignedRole === "PATIENT"
                ? `SYC-${patientProfileId.replace(/-/g, "").slice(0, 6).toUpperCase()}`
                : null,
          },
        });
      },
    );

    // -------------------------------------------------------------------------
    // POST /api/v1/auth/login
    // -------------------------------------------------------------------------
    app.post(
      "/login",
      {
        schema: {
          tags: ["Auth"],
          summary:
            "Unified phone/email authentication with Argon2id + brute-force protection",
          body: z
            .object({
              identifier: z.string().min(3).max(254).optional(),
              email: z.string().min(3).max(254).optional(),
              password: z.string().min(1).max(128),
            })
            .refine(
              (data) => Boolean((data.identifier ?? data.email)?.trim()),
              {
                message:
                  "An email address or international phone number is required",
              },
            ),
          response: {
            200: z.object({
              accessToken: z.string(),
              user: AuthUserSummarySchema,
            }),
          },
        },
      },
      async (request, reply) => {
        await enforceRateLimit(valkey, reply, `login:${request.ip}`, 5, 60);

        const rawIdentifier = (
          request.body.identifier ??
          request.body.email ??
          ""
        ).trim();
        const parsedIdentifier = parseLoginIdentifier(rawIdentifier);
        const targetBlindIdx = computeBlindIndex(
          parsedIdentifier
            ? parsedIdentifier.normalized
            : rawIdentifier.toLowerCase(),
          deps.env.SYC_BLIND_INDEX_PEPPER_HEX,
        );

        if (await isAccountLocked(valkey, targetBlindIdx)) {
          throw new TooManyRequestsError(
            "Account temporarily locked due to repeated failed attempts",
            "ACCOUNT_LOCKED",
          );
        }

        if (!parsedIdentifier) {
          await verifyDummyPassword(request.body.password);
          await recordLoginFailure(valkey, targetBlindIdx);
          await writeSystemAuditLog({
            actorUserId: null,
            actorRole: "ANONYMOUS",
            action: "AUTH_LOGIN_FAILED",
            resourceType: "auth_session",
            metadata: { reason: "invalid_identifier_format" },
          });
          throw new UnauthorizedError("Invalid credentials");
        }

        const lookup = await withDbContext(
          {
            userId: "00000000-0000-0000-0000-000000000000",
            role: "PLATFORM_ADMIN",
          },
          async (tx) => {
            const [user] = await tx
              .select()
              .from(users)
              .where(
                parsedIdentifier.kind === "email"
                  ? or(
                      eq(users.emailBlindIdx, targetBlindIdx),
                      eq(users.emailNormalized, parsedIdentifier.normalized),
                    )
                  : eq(users.phoneBlindIdx, targetBlindIdx),
              )
              .limit(1);

            if (!user) return null;

            // Auto-elevate configured admin emails or admin phones (never downgrade SUPER_ADMIN)
            const isAdminByEmail =
              user.emailNormalized !== null &&
              deps.env.ADMIN_EMAILS.includes(
                user.emailNormalized.toLowerCase(),
              );
            const isAdminByPhone =
              user.phoneBlindIdx !== null &&
              deps.env.ADMIN_PHONES.some(
                (p) =>
                  computeBlindIndex(p, deps.env.SYC_BLIND_INDEX_PEPPER_HEX) ===
                  user.phoneBlindIdx,
              );
            if (
              (isAdminByEmail || isAdminByPhone) &&
              user.role !== "PLATFORM_ADMIN" &&
              user.role !== "SUPER_ADMIN"
            ) {
              const fallbackEmail =
                user.emailNormalized ?? deps.env.ADMIN_EMAILS[0] ?? null;
              const fallbackEmailIdx = fallbackEmail
                ? computeBlindIndex(
                    fallbackEmail,
                    deps.env.SYC_BLIND_INDEX_PEPPER_HEX,
                  )
                : user.emailBlindIdx;
              await tx
                .update(users)
                .set({
                  role: "PLATFORM_ADMIN",
                  emailNormalized: fallbackEmail,
                  emailBlindIdx: fallbackEmailIdx,
                  updatedAt: new Date(),
                })
                .where(eq(users.id, user.id));
              user.role = "PLATFORM_ADMIN";
              user.emailNormalized = fallbackEmail;
            }

            let clinicId: string | null = null;
            if (
              user.role === "CLINIC_ADMIN" ||
              user.role === "CLINIC_STAFF"
            ) {
              const [membership] = await tx
                .select({ clinicId: clinicMembers.clinicId })
                .from(clinicMembers)
                .where(eq(clinicMembers.userId, user.id))
                .limit(1);
              clinicId = membership?.clinicId ?? null;
            }

            const [totp] = await tx
              .select({
                isEnabled: userTotpSecrets.isEnabled,
                isVerified: userTotpSecrets.isVerified,
              })
              .from(userTotpSecrets)
              .where(eq(userTotpSecrets.userId, user.id))
              .limit(1);

            return {
              user,
              clinicId,
              mfaEnrolled: Boolean(totp?.isEnabled && totp?.isVerified),
            };
          },
        );

        if (!lookup || !lookup.user.isActive) {
          await verifyDummyPassword(request.body.password);
          await recordLoginFailure(valkey, targetBlindIdx);
          await writeSystemAuditLog({
            actorUserId: lookup?.user.id ?? null,
            actorRole: "ANONYMOUS",
            action: "AUTH_LOGIN_FAILED",
            resourceType: "auth_session",
            metadata: { reason: "invalid_credentials" },
          });
          throw new UnauthorizedError("Invalid credentials");
        }

        const passwordValid = await verifyPassword(
          request.body.password,
          lookup.user.passwordHash,
        );
        if (!passwordValid) {
          await recordLoginFailure(valkey, targetBlindIdx);
          await writeSystemAuditLog({
            actorUserId: lookup.user.id,
            actorRole: lookup.user.role,
            action: "AUTH_LOGIN_FAILED",
            resourceType: "auth_session",
            clinicId: lookup.clinicId,
            metadata: { reason: "invalid_password" },
          });
          throw new UnauthorizedError("Invalid credentials");
        }

        await clearLoginFailures(valkey, targetBlindIdx);

        const sessionId = randomUUID();
        const familyId = randomUUID();
        const rawRefreshToken = generateOpaqueRefreshToken();
        const refreshTokenHash = sha256Hex(rawRefreshToken);

        const loginTelemetry = buildUserTelemetryUpdate(
          extractClientMetadata(request),
        );

        await withDbContext(
          {
            userId: lookup.user.id,
            role: lookup.user.role,
            clinicId: lookup.clinicId,
          },
          async (tx) => {
            await tx.insert(userSessions).values({
              id: sessionId,
              userId: lookup.user.id,
              refreshTokenHash,
              familyId,
              mfaVerified: false,
              expiresAt: new Date(Date.now() + REFRESH_TTL_SECONDS * 1000),
            });

            await tx
              .update(users)
              .set(loginTelemetry)
              .where(eq(users.id, lookup.user.id));

            await writeAuditLog(tx, {
              actorUserId: lookup.user.id,
              actorRole: lookup.user.role,
              action: "AUTH_LOGIN_SUCCESS",
              resourceType: "auth_session",
              resourceId: sessionId,
              clinicId: lookup.clinicId,
            });
          },
        );

        const identitySummary = await resolveAccountIdentitySummary(
          lookup.user.id,
          lookup.user.role,
          lookup.user.emailNormalized,
          deps.envelopeCrypto,
          lookup.user.isTestAccount,
        );

        const mfaRequired = PRIVILEGED_ROLES.has(lookup.user.role);
        const accessToken = await deps.jwtService.signAccessToken({
          sub: lookup.user.id,
          role: lookup.user.role,
          cid: lookup.clinicId,
          mfa: false,
          sid: sessionId,
        });

        setRefreshCookie(reply, deps.env, rawRefreshToken);

        return reply.code(200).send({
          accessToken,
          user: {
            id: lookup.user.id,
            role: lookup.user.role,
            clinicId: lookup.clinicId,
            mfaRequired,
            mfaEnrolled: lookup.mfaEnrolled,
            mfaVerified: false,
            isAdminPreview: false,
            ...identitySummary,
          },
        });
      },
    );

    // -------------------------------------------------------------------------
    // POST /api/v1/auth/refresh (Opaque Rotation + Family Reuse Detection)
    // -------------------------------------------------------------------------
    app.post(
      "/refresh",
      {
        preHandler: [deps.guards.requireCsrfProtection],
        schema: {
          tags: ["Auth"],
          summary: "Rotate refresh cookie with family theft detection",
          response: {
            200: z.object({
              accessToken: z.string(),
              user: AuthUserSummarySchema,
            }),
          },
        },
      },
      async (request, reply) => {
        await enforceRateLimit(valkey, reply, `refresh:${request.ip}`, 30, 60);

        const rawToken = request.cookies[cookieCfg.name];
        if (!rawToken) {
          throw new UnauthorizedError("Missing refresh cookie");
        }

        const presentedHash = sha256Hex(rawToken);
        const newSessionId = randomUUID();
        const newRawRefreshToken = generateOpaqueRefreshToken();
        const newRefreshHash = sha256Hex(newRawRefreshToken);

        const outcome = await withDbContext(
          {
            userId: "00000000-0000-0000-0000-000000000000",
            role: "PLATFORM_ADMIN",
          },
          async (tx) => {
            const [session] = await tx
              .select()
              .from(userSessions)
              .where(eq(userSessions.refreshTokenHash, presentedHash))
              .limit(1);

            if (!session) {
              return { status: "INVALID" as const };
            }

            // REUSE DETECTED: previously rotated or revoked token presented again
            if (session.revokedAt !== null) {
              const familySessions = await tx
                .select({ id: userSessions.id })
                .from(userSessions)
                .where(eq(userSessions.familyId, session.familyId));

              await tx
                .update(userSessions)
                .set({ revokedAt: new Date() })
                .where(eq(userSessions.familyId, session.familyId));

              await writeAuditLog(tx, {
                actorUserId: session.userId,
                actorRole: "ANONYMOUS",
                action: "AUTH_TOKEN_REUSE_DETECTED",
                resourceType: "auth_session_family",
                resourceId: session.familyId,
                metadata: {
                  compromisedSessionId: session.id,
                  revokedCount: familySessions.length,
                },
              });

              return {
                status: "REUSE_DETECTED" as const,
                familySessionIds: familySessions.map((s) => s.id),
              };
            }

            if (session.expiresAt.getTime() <= Date.now()) {
              return { status: "EXPIRED" as const };
            }

            const [user] = await tx
              .select()
              .from(users)
              .where(eq(users.id, session.userId))
              .limit(1);

            if (!user || !user.isActive) {
              return { status: "INVALID" as const };
            }

            let clinicId: string | null = null;
            if (
              user.role === "CLINIC_ADMIN" ||
              user.role === "CLINIC_STAFF"
            ) {
              const [membership] = await tx
                .select({ clinicId: clinicMembers.clinicId })
                .from(clinicMembers)
                .where(eq(clinicMembers.userId, user.id))
                .limit(1);
              clinicId = membership?.clinicId ?? null;
            }

            const [totp] = await tx
              .select({
                isEnabled: userTotpSecrets.isEnabled,
                isVerified: userTotpSecrets.isVerified,
              })
              .from(userTotpSecrets)
              .where(eq(userTotpSecrets.userId, user.id))
              .limit(1);

            // Rotate atomically (preserving impersonatedByAdminId for Test Mode sessions)
            const ttlMs = session.impersonatedByAdminId
              ? 2 * 3600 * 1000
              : REFRESH_TTL_SECONDS * 1000;
            await tx.insert(userSessions).values({
              id: newSessionId,
              userId: user.id,
              refreshTokenHash: newRefreshHash,
              familyId: session.familyId,
              mfaVerified: session.mfaVerified,
              impersonatedByAdminId: session.impersonatedByAdminId ?? null,
              expiresAt: new Date(Date.now() + ttlMs),
            });

            await tx
              .update(userSessions)
              .set({
                revokedAt: new Date(),
                replacedBySessionId: newSessionId,
              })
              .where(eq(userSessions.id, session.id));

            return {
              status: "ROTATED" as const,
              user,
              clinicId,
              mfaVerified: session.mfaVerified,
              impersonatedByAdminId: session.impersonatedByAdminId ?? null,
              mfaEnrolled: Boolean(totp?.isEnabled && totp?.isVerified),
              oldSessionId: session.id,
            };
          },
        );

        if (outcome.status === "REUSE_DETECTED") {
          for (const sid of outcome.familySessionIds) {
            await valkey.set(`session:revoked:${sid}`, "1", "EX", 900);
          }
          clearRefreshCookie(reply, deps.env);
          throw new UnauthorizedError(
            "Refresh token reuse detected; session family revoked",
            "TOKEN_REUSE_DETECTED",
          );
        }

        if (outcome.status !== "ROTATED") {
          clearRefreshCookie(reply, deps.env);
          throw new UnauthorizedError("Invalid or expired refresh token");
        }

        // Mark rotated old session ID revoked in Valkey so old 10m JWTs also expire if needed?
        // Note: old JWTs remain valid for their max 10m unless logout/compromise, OR keep active until logout/theft.

        const refreshedIdentitySummary = await resolveAccountIdentitySummary(
          outcome.user.id,
          outcome.user.role,
          outcome.user.emailNormalized,
          deps.envelopeCrypto,
          outcome.user.isTestAccount,
        );

        const accessToken = await deps.jwtService.signAccessToken({
          sub: outcome.user.id,
          role: outcome.user.role,
          cid: outcome.clinicId,
          mfa: outcome.mfaVerified,
          sid: newSessionId,
          imp: outcome.impersonatedByAdminId,
        });

        setRefreshCookie(reply, deps.env, newRawRefreshToken);

        return reply.code(200).send({
          accessToken,
          user: {
            id: outcome.user.id,
            role: outcome.user.role,
            clinicId: outcome.clinicId,
            mfaRequired: PRIVILEGED_ROLES.has(outcome.user.role),
            mfaEnrolled: outcome.mfaEnrolled,
            mfaVerified: outcome.mfaVerified,
            isAdminPreview: Boolean(outcome.impersonatedByAdminId),
            ...refreshedIdentitySummary,
          },
        });
      },
    );

    // -------------------------------------------------------------------------
    // POST /api/v1/auth/logout
    // -------------------------------------------------------------------------
    app.post(
      "/logout",
      {
        preHandler: [deps.guards.requireCsrfProtection],
        schema: {
          tags: ["Auth"],
          summary: "Revoke current session and clear refresh cookie",
          response: {
            204: z.undefined(),
          },
        },
      },
      async (request, reply) => {
        const rawToken = request.cookies[cookieCfg.name];
        const authHeader = request.headers.authorization;
        let sidFromJwt: string | null = null;

        if (authHeader?.startsWith("Bearer ")) {
          try {
            const claims = await deps.jwtService.verifyAccessToken(
              authHeader.slice("Bearer ".length).trim(),
            );
            sidFromJwt = claims.sid;
          } catch {
            // Ignore expired/invalid JWT on logout
          }
        }

        if (rawToken || sidFromJwt) {
          const revokedIds = await withDbContext(
            {
              userId: "00000000-0000-0000-0000-000000000000",
              role: "PLATFORM_ADMIN",
            },
            async (tx) => {
              const ids: string[] = [];
              if (rawToken) {
                const rows = await tx
                  .update(userSessions)
                  .set({ revokedAt: new Date() })
                  .where(eq(userSessions.refreshTokenHash, sha256Hex(rawToken)))
                  .returning({ id: userSessions.id });
                for (const r of rows) ids.push(r.id);
              }
              if (sidFromJwt) {
                await tx
                  .update(userSessions)
                  .set({ revokedAt: new Date() })
                  .where(eq(userSessions.id, sidFromJwt));
                ids.push(sidFromJwt);
              }
              return ids;
            },
          );

          for (const sid of revokedIds) {
            await valkey.set(`session:revoked:${sid}`, "1", "EX", 900);
          }
        }

        clearRefreshCookie(reply, deps.env);
        return reply.code(204).send();
      },
    );

    // -------------------------------------------------------------------------
    // GET /api/v1/auth/me
    // -------------------------------------------------------------------------
    app.get(
      "/me",
      {
        preHandler: [deps.guards.requireAuth],
        schema: {
          tags: ["Auth"],
          summary: "Get current authenticated session metadata",
          response: {
            200: AuthUserSummarySchema,
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const { mfaEnrolled, emailNormalized, isTestAccount } =
          await withDbContext(
            {
              userId: "00000000-0000-0000-0000-000000000000",
              role: "PLATFORM_ADMIN",
            },
            async (tx) => {
              const [user] = await tx
                .select({
                  emailNormalized: users.emailNormalized,
                  isTestAccount: users.isTestAccount,
                })
                .from(users)
                .where(eq(users.id, actor.userId))
                .limit(1);

              const [totp] = await tx
                .select({
                  isEnabled: userTotpSecrets.isEnabled,
                  isVerified: userTotpSecrets.isVerified,
                })
                .from(userTotpSecrets)
                .where(eq(userTotpSecrets.userId, actor.userId))
                .limit(1);
              return {
                mfaEnrolled: Boolean(totp?.isEnabled && totp?.isVerified),
                emailNormalized: user?.emailNormalized ?? null,
                isTestAccount: Boolean(user?.isTestAccount),
              };
            },
          );

        const identitySummary = await resolveAccountIdentitySummary(
          actor.userId,
          actor.role,
          emailNormalized,
          deps.envelopeCrypto,
          isTestAccount,
        );

        return {
          id: actor.userId,
          role: actor.role,
          clinicId: actor.clinicId,
          mfaRequired: PRIVILEGED_ROLES.has(actor.role),
          mfaEnrolled,
          mfaVerified: actor.mfa,
          isAdminPreview: Boolean(actor.impersonatedByAdminId),
          ...identitySummary,
        };
      },
    );

    // -------------------------------------------------------------------------
    // POST /api/v1/auth/mfa/setup
    // -------------------------------------------------------------------------
    app.post(
      "/mfa/setup",
      {
        preHandler: [deps.guards.requireAuth],
        schema: {
          tags: ["Auth / MFA"],
          summary: "Initialize TOTP secret (RFC 6238) and 8 backup codes",
          response: {
            200: z.object({
              secretBase32: z.string(),
              otpauthUri: z.string(),
              backupCodes: z.array(z.string()),
            }),
          },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        await enforceRateLimit(
          valkey,
          reply,
          `mfa-setup:${actor.userId}`,
          5,
          60,
        );

        const secretBase32 = generateTotpSecretBase32();
        const backupCodes = generateBackupCodes(8);
        const backupHashes = backupCodes.map((c) =>
          computeBlindIndex(c, deps.env.SYC_BLIND_INDEX_PEPPER_HEX),
        );

        const wrappedSecret = await deps.keyProvider.wrapDataKey(
          Buffer.from(secretBase32, "utf8"),
          `syc:totp:${actor.userId}`,
        );

        const email = await withDbContext(
          {
            userId: actor.userId,
            role: actor.role === "SUPER_ADMIN" ? "SUPER_ADMIN" : "PLATFORM_ADMIN",
          },
          async (tx) => {
            const [user] = await tx
              .select({ emailNormalized: users.emailNormalized })
              .from(users)
              .where(eq(users.id, actor.userId))
              .limit(1);

            const [existing] = await tx
              .select({
                isEnabled: userTotpSecrets.isEnabled,
                isVerified: userTotpSecrets.isVerified,
              })
              .from(userTotpSecrets)
              .where(eq(userTotpSecrets.userId, actor.userId))
              .limit(1);

            if (existing?.isEnabled && existing?.isVerified && !actor.mfa) {
              throw new ForbiddenError(
                "MFA is already enabled; verify current MFA before re-enrolling",
                "MFA_REQUIRED",
              );
            }

            await tx
              .insert(userTotpSecrets)
              .values({
                userId: actor.userId,
                encryptedSecret: wrappedSecret.ciphertextB64,
                iv: wrappedSecret.ivB64,
                authTag: wrappedSecret.authTagB64,
                keyVersion: wrappedSecret.keyVersion,
                isEnabled: false,
                isVerified: false,
                backupCodesHashes: backupHashes,
              })
              .onConflictDoUpdate({
                target: userTotpSecrets.userId,
                set: {
                  encryptedSecret: wrappedSecret.ciphertextB64,
                  iv: wrappedSecret.ivB64,
                  authTag: wrappedSecret.authTagB64,
                  keyVersion: wrappedSecret.keyVersion,
                  isEnabled: false,
                  isVerified: false,
                  backupCodesHashes: backupHashes,
                  verifiedAt: null,
                },
              });

            return user?.emailNormalized ?? actor.userId;
          },
        );

        return {
          secretBase32,
          otpauthUri: buildOtpAuthUri({
            secretBase32,
            accountEmail: email,
          }),
          backupCodes,
        };
      },
    );

    // -------------------------------------------------------------------------
    // POST /api/v1/auth/mfa/verify
    // -------------------------------------------------------------------------
    app.post(
      "/mfa/verify",
      {
        preHandler: [deps.guards.requireAuth],
        schema: {
          tags: ["Auth / MFA"],
          summary: "Confirm TOTP enrollment with first valid 6-digit code",
          body: z.object({
            code: z.string().regex(/^\d{6}$/),
          }),
          response: {
            200: z.object({
              accessToken: z.string(),
              mfaVerified: z.literal(true),
            }),
          },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        await enforceRateLimit(
          valkey,
          reply,
          `mfa-verify:${actor.userId}`,
          5,
          60,
        );

        const row = await withDbContext(
          {
            userId: "00000000-0000-0000-0000-000000000000",
            role: "PLATFORM_ADMIN",
          },
          async (tx) => {
            const [secret] = await tx
              .select()
              .from(userTotpSecrets)
              .where(eq(userTotpSecrets.userId, actor.userId))
              .limit(1);
            return secret ?? null;
          },
        );

        if (!row) {
          throw new UnauthorizedError("TOTP setup not initialized");
        }

        const secretBuf = await deps.keyProvider.unwrapDataKey(
          {
            ciphertextB64: row.encryptedSecret,
            ivB64: row.iv,
            authTagB64: row.authTag,
            keyVersion: row.keyVersion,
          },
          `syc:totp:${actor.userId}`,
        );
        const secretBase32 = secretBuf.toString("utf8");
        secretBuf.fill(0);

        const valid = await verifyTotpWithReplayGuard({
          valkey,
          userId: actor.userId,
          secretBase32,
          code: request.body.code,
        });

        if (!valid) {
          throw new UnauthorizedError("Invalid or replayed TOTP code");
        }

        await withDbContext(
          {
            userId: actor.userId,
            role: actor.role === "SUPER_ADMIN" ? "SUPER_ADMIN" : "PLATFORM_ADMIN",
          },
          async (tx) => {
            await tx
              .update(userTotpSecrets)
              .set({
                isEnabled: true,
                isVerified: true,
                verifiedAt: new Date(),
              })
              .where(eq(userTotpSecrets.userId, actor.userId));

            await tx
              .update(userSessions)
              .set({ mfaVerified: true })
              .where(
                and(
                  eq(userSessions.id, actor.sessionId),
                  eq(userSessions.userId, actor.userId),
                ),
              );

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: actor.role,
              action: "AUTH_MFA_ENABLED",
              resourceType: "user_totp_secret",
              resourceId: row.id,
              clinicId: actor.clinicId,
            });
          },
        );

        const accessToken = await deps.jwtService.signAccessToken({
          sub: actor.userId,
          role: actor.role,
          cid: actor.clinicId,
          mfa: true,
          sid: actor.sessionId,
        });

        return { accessToken, mfaVerified: true as const };
      },
    );

    // -------------------------------------------------------------------------
    // POST /api/v1/auth/mfa/challenge
    // -------------------------------------------------------------------------
    app.post(
      "/mfa/challenge",
      {
        preHandler: [deps.guards.requireAuth],
        schema: {
          tags: ["Auth / MFA"],
          summary: "Verify TOTP or backup code to elevate session MFA state",
          body: z.object({
            code: z.string().min(6).max(16),
          }),
          response: {
            200: z.object({
              accessToken: z.string(),
              mfaVerified: z.literal(true),
            }),
          },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        await enforceRateLimit(
          valkey,
          reply,
          `mfa-challenge:${actor.userId}`,
          5,
          60,
        );

        const row = await withDbContext(
          {
            userId: "00000000-0000-0000-0000-000000000000",
            role: "PLATFORM_ADMIN",
          },
          async (tx) => {
            const [secret] = await tx
              .select()
              .from(userTotpSecrets)
              .where(eq(userTotpSecrets.userId, actor.userId))
              .limit(1);
            return secret ?? null;
          },
        );

        if (!row || !row.isEnabled || !row.isVerified) {
          throw new ForbiddenError(
            "MFA enrollment required before challenge",
            "MFA_NOT_ENROLLED",
          );
        }

        const trimmed = request.body.code.trim();
        let verified = false;
        let usedBackupHash: string | null = null;

        if (/^\d{6}$/.test(trimmed)) {
          const secretBuf = await deps.keyProvider.unwrapDataKey(
            {
              ciphertextB64: row.encryptedSecret,
              ivB64: row.iv,
              authTagB64: row.authTag,
              keyVersion: row.keyVersion,
            },
            `syc:totp:${actor.userId}`,
          );
          const secretBase32 = secretBuf.toString("utf8");
          secretBuf.fill(0);

          verified = await verifyTotpWithReplayGuard({
            valkey,
            userId: actor.userId,
            secretBase32,
            code: trimmed,
          });
        } else {
          const candidateHash = computeBlindIndex(
            trimmed.toUpperCase(),
            deps.env.SYC_BLIND_INDEX_PEPPER_HEX,
          );
          if (row.backupCodesHashes.includes(candidateHash)) {
            verified = true;
            usedBackupHash = candidateHash;
          }
        }

        if (!verified) {
          await writeSystemAuditLog({
            actorUserId: actor.userId,
            actorRole: actor.role,
            action: "AUTH_MFA_CHALLENGE_FAILED",
            resourceType: "auth_session",
            resourceId: actor.sessionId,
            clinicId: actor.clinicId,
          });
          throw new UnauthorizedError("Invalid or replayed MFA code");
        }

        await withDbContext(
          {
            userId: actor.userId,
            role: actor.role === "SUPER_ADMIN" ? "SUPER_ADMIN" : "PLATFORM_ADMIN",
          },
          async (tx) => {
            if (usedBackupHash) {
              const remaining = row.backupCodesHashes.filter(
                (h) => h !== usedBackupHash,
              );
              await tx
                .update(userTotpSecrets)
                .set({ backupCodesHashes: remaining })
                .where(eq(userTotpSecrets.userId, actor.userId));
            }

            await tx
              .update(userSessions)
              .set({ mfaVerified: true })
              .where(
                and(
                  eq(userSessions.id, actor.sessionId),
                  eq(userSessions.userId, actor.userId),
                ),
              );
          },
        );

        const accessToken = await deps.jwtService.signAccessToken({
          sub: actor.userId,
          role: actor.role,
          cid: actor.clinicId,
          mfa: true,
          sid: actor.sessionId,
        });

        return { accessToken, mfaVerified: true as const };
      },
    );

    // -------------------------------------------------------------------------
    // GET /api/v1/auth/google/status — Check if Google OAuth is configured
    // -------------------------------------------------------------------------
    app.get(
      "/google/status",
      {
        schema: {
          tags: ["Auth"],
          summary: "Check whether Google OAuth sign-in is enabled",
          response: {
            200: z.object({ enabled: z.boolean() }),
          },
        },
      },
      async () => ({
        enabled: Boolean(
          deps.env.GOOGLE_CLIENT_ID && deps.env.GOOGLE_CLIENT_SECRET,
        ),
      }),
    );

    // -------------------------------------------------------------------------
    // GET /api/v1/auth/google/start — Initiate Google OAuth 2.0 + PKCE flow
    // -------------------------------------------------------------------------
    app.get(
      "/google/start",
      {
        schema: {
          tags: ["Auth"],
          summary: "Start Google OAuth 2.0 + OIDC PKCE sign-in",
          querystring: z.object({
            next: z.string().max(300).optional(),
          }),
        },
      },
      async (req, reply) => {
        const publicOrigin = resolveAllowedPublicOrigin(
          req.headers["x-syc-public-origin"],
          deps.env,
        );
        if (!deps.env.GOOGLE_CLIENT_ID || !deps.env.GOOGLE_CLIENT_SECRET) {
          return reply.redirect(
            `${publicOrigin}/login?error=google_not_configured`,
            302,
          );
        }

        const valkey = getValkey();
        await enforceRateLimit(
          valkey,
          reply,
          `oauth_google_start:${req.ip}`,
          30,
          60,
        );

        const nextPath = sanitizeNextPath(req.query.next);
        const redirectUri =
          deps.env.GOOGLE_REDIRECT_URI ||
          `${publicOrigin}/api/v1/auth/google/callback`;
        const state = randomBytes(32).toString("base64url");
        const nonce = randomBytes(24).toString("base64url");
        const codeVerifier = randomBytes(32).toString("base64url");
        const codeChallenge = createHash("sha256")
          .update(codeVerifier, "utf8")
          .digest("base64url");

        await valkey.set(
          `oauth:google:state:${state}`,
          JSON.stringify({
            codeVerifier,
            nonce,
            redirectUri,
            publicOrigin,
            nextPath,
          }),
          "EX",
          GOOGLE_OAUTH_STATE_TTL_SECONDS,
        );

        const authorizeUrl = new URL(
          "https://accounts.google.com/o/oauth2/v2/auth",
        );
        authorizeUrl.searchParams.set("client_id", deps.env.GOOGLE_CLIENT_ID);
        authorizeUrl.searchParams.set("redirect_uri", redirectUri);
        authorizeUrl.searchParams.set("response_type", "code");
        authorizeUrl.searchParams.set("scope", "openid email profile");
        authorizeUrl.searchParams.set("state", state);
        authorizeUrl.searchParams.set("nonce", nonce);
        authorizeUrl.searchParams.set("code_challenge", codeChallenge);
        authorizeUrl.searchParams.set("code_challenge_method", "S256");
        authorizeUrl.searchParams.set("prompt", "select_account");

        return reply.redirect(authorizeUrl.toString(), 302);
      },
    );

    // -------------------------------------------------------------------------
    // GET /api/v1/auth/google/callback — Exchange code, verify OIDC id_token, issue session
    // -------------------------------------------------------------------------
    app.get(
      "/google/callback",
      {
        schema: {
          tags: ["Auth"],
          summary: "Handle Google OAuth 2.0 callback",
          querystring: z.object({
            code: z.string().optional(),
            state: z.string().optional(),
            error: z.string().optional(),
          }),
        },
      },
      async (req, reply) => {
        const fallbackOrigin = resolveAllowedPublicOrigin(
          req.headers["x-syc-public-origin"],
          deps.env,
        );
        if (!deps.env.GOOGLE_CLIENT_ID || !deps.env.GOOGLE_CLIENT_SECRET) {
          return reply.redirect(
            `${fallbackOrigin}/login?error=google_not_configured`,
            302,
          );
        }

        const state = req.query.state;
        if (!state) {
          return reply.redirect(
            `${fallbackOrigin}/login?error=google_session_expired`,
            302,
          );
        }

        const valkey = getValkey();
        const stateKey = `oauth:google:state:${state}`;
        const rawState = await valkey.get(stateKey);
        await valkey.del(stateKey); // Single-use anti-replay

        if (!rawState) {
          return reply.redirect(
            `${fallbackOrigin}/login?error=google_session_expired`,
            302,
          );
        }

        let saved: {
          codeVerifier: string;
          nonce: string;
          redirectUri: string;
          publicOrigin: string;
          nextPath: string;
        };
        try {
          saved = JSON.parse(rawState);
        } catch {
          return reply.redirect(
            `${fallbackOrigin}/login?error=google_session_expired`,
            302,
          );
        }

        const publicOrigin = saved.publicOrigin || fallbackOrigin;

        if (req.query.error || !req.query.code) {
          return reply.redirect(
            `${publicOrigin}/login?error=google_canceled`,
            302,
          );
        }

        try {
          // 1. Exchange authorization code + PKCE verifier for Google tokens
          const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              code: req.query.code,
              client_id: deps.env.GOOGLE_CLIENT_ID,
              client_secret: deps.env.GOOGLE_CLIENT_SECRET,
              redirect_uri: saved.redirectUri,
              grant_type: "authorization_code",
              code_verifier: saved.codeVerifier,
            }),
          });

          if (!tokenRes.ok) {
            req.log.warn(
              { status: tokenRes.status },
              "Google OAuth token exchange failed",
            );
            return reply.redirect(
              `${publicOrigin}/login?error=google_failed`,
              302,
            );
          }

          const tokenJson = (await tokenRes.json()) as { id_token?: string };
          if (!tokenJson.id_token) {
            return reply.redirect(
              `${publicOrigin}/login?error=google_failed`,
              302,
            );
          }

          // 2. Cryptographically verify Google OIDC id_token against official JWKS
          const { payload } = await jwtVerify(tokenJson.id_token, GOOGLE_JWKS, {
            issuer: ["https://accounts.google.com", "accounts.google.com"],
            audience: deps.env.GOOGLE_CLIENT_ID,
          });

          if (
            payload.nonce !== saved.nonce ||
            payload.email_verified !== true ||
            typeof payload.email !== "string"
          ) {
            return reply.redirect(
              `${publicOrigin}/login?error=google_unverified_email`,
              302,
            );
          }

          const emailNormalized = payload.email.trim().toLowerCase();
          const emailBlindIdx = computeBlindIndex(
            emailNormalized,
            deps.env.SYC_BLIND_INDEX_PEPPER_HEX,
          );
          const isConfiguredAdminEmail =
            deps.env.ADMIN_EMAILS.includes(emailNormalized);

          // 3. Find existing user by email blind index, or link to active phone-registered session, or provision a new user
          const activeRefreshToken = req.cookies[cookieCfg.name];
          const activeRefreshHash = activeRefreshToken
            ? sha256Hex(activeRefreshToken)
            : null;

          let user = await withDbContext(
            {
              userId: "00000000-0000-0000-0000-000000000000",
              role: "PLATFORM_ADMIN",
            },
            async (tx) => {
              const [found] = await tx
                .select()
                .from(users)
                .where(
                  or(
                    eq(users.emailBlindIdx, emailBlindIdx),
                    eq(users.emailNormalized, emailNormalized),
                  ),
                )
                .limit(1);
              if (found) {
                if (
                  isConfiguredAdminEmail &&
                  found.role !== "PLATFORM_ADMIN" &&
                  found.role !== "SUPER_ADMIN"
                ) {
                  await tx
                    .update(users)
                    .set({ role: "PLATFORM_ADMIN", updatedAt: new Date() })
                    .where(eq(users.id, found.id));
                  return { ...found, role: "PLATFORM_ADMIN" as const };
                }
                return found;
              }

              // If the user is already signed in with a phone-only account, link this Google email to their existing record
              if (activeRefreshHash) {
                const [activeSess] = await tx
                  .select({
                    userId: userSessions.userId,
                    revokedAt: userSessions.revokedAt,
                    expiresAt: userSessions.expiresAt,
                  })
                  .from(userSessions)
                  .where(eq(userSessions.refreshTokenHash, activeRefreshHash))
                  .limit(1);

                if (
                  activeSess &&
                  activeSess.revokedAt === null &&
                  activeSess.expiresAt.getTime() > Date.now()
                ) {
                  const [currentUser] = await tx
                    .select()
                    .from(users)
                    .where(eq(users.id, activeSess.userId))
                    .limit(1);

                  if (
                    currentUser &&
                    currentUser.isActive &&
                    currentUser.emailNormalized === null
                  ) {
                    const nextRole: UserRole = isConfiguredAdminEmail
                      ? "PLATFORM_ADMIN"
                      : currentUser.role;
                    const [linked] = await tx
                      .update(users)
                      .set({
                        emailNormalized,
                        emailBlindIdx,
                        role: nextRole,
                        updatedAt: new Date(),
                      })
                      .where(eq(users.id, currentUser.id))
                      .returning();

                    await tx
                      .update(patientProfiles)
                      .set({
                        emailPromptDismissedAt: new Date(),
                        updatedAt: new Date(),
                      })
                      .where(eq(patientProfiles.userId, currentUser.id));

                    return linked ?? null;
                  }
                }
              }

              return null;
            },
          );

          let isNewPatient = false;

          if (!user) {
            isNewPatient = true;
            const randomPasswordHash = await hashPassword(
              randomBytes(32).toString("base64url"),
            );
            const { firstName, lastName } = splitGoogleName(
              payload.given_name,
              payload.family_name,
              payload.name,
            );

            const newUserId = randomUUID();
            const targetRole: UserRole = isConfiguredAdminEmail
              ? "PLATFORM_ADMIN"
              : "PATIENT";
            const newPatientProfileId = randomUUID();
            const { plaintextKey: dek, wrapped } =
              await deps.envelopeCrypto.generateWrappedForPatient(
                newPatientProfileId,
              );
            const encryptedPhi = deps.envelopeCrypto.encryptPhiWithDek(
              newPatientProfileId,
              dek,
              {
                firstName,
                lastName,
              },
            );
            dek.fill(0);

            const createdUser = await withDbContext(
              { userId: newUserId, role: targetRole },
              async (tx) => {
                const [u] = await tx
                  .insert(users)
                  .values({
                    id: newUserId,
                    role: targetRole,
                    emailNormalized,
                    emailBlindIdx,
                    phoneBlindIdx: null,
                    passwordHash: randomPasswordHash,
                    isActive: true,
                  })
                  .returning();

                if (targetRole === "PATIENT") {
                  await tx.insert(patientProfiles).values({
                    id: newPatientProfileId,
                    userId: newUserId,
                    ...encryptedPhi,
                    phoneBlindIdx: null,
                    preferredLocale: "en",
                    countryCode: "GB",
                    emailNotificationsOptIn: false,
                    emailPromptDismissedAt: new Date(),
                  });

                  await deps.envelopeCrypto.saveWrappedPatientKey(
                    tx,
                    newPatientProfileId,
                    wrapped,
                  );

                  await writeAuditLog(tx, {
                    actorUserId: newUserId,
                    actorRole: "PATIENT",
                    action: "PATIENT_REGISTERED",
                    resourceType: "patient_profile",
                    resourceId: newPatientProfileId,
                    metadata: {
                      provider: "google",
                      hasEmail: true,
                    },
                  });
                }

                return u!;
              },
            );

            user = createdUser;
          } else if (!user.isActive) {
            return reply.redirect(
              `${publicOrigin}/login?error=account_disabled`,
              302,
            );
          }

          // 4. Create refresh session & set HttpOnly refresh cookie
          const refreshToken = generateOpaqueRefreshToken();
          const refreshHash = sha256Hex(refreshToken);
          const familyId = randomUUID();
          const expiresAt = new Date(Date.now() + REFRESH_TTL_SECONDS * 1000);

          const oauthTelemetry = buildUserTelemetryUpdate(
            extractClientMetadata(req),
          );

          const sessionId = await withDbContext(
            {
              userId: user.id,
              role: user.role === "SUPER_ADMIN" ? "SUPER_ADMIN" : "PLATFORM_ADMIN",
            },
            async (tx) => {
              const [sess] = await tx
                .insert(userSessions)
                .values({
                  userId: user.id,
                  refreshTokenHash: refreshHash,
                  familyId,
                  mfaVerified: false,
                  expiresAt,
                })
                .returning({ id: userSessions.id });
              await tx
                .update(users)
                .set(oauthTelemetry)
                .where(eq(users.id, user.id));
              return sess!.id;
            },
          );

          await writeSystemAuditLog({
            actorUserId: user.id,
            actorRole: user.role,
            action: "AUTH_LOGIN_SUCCESS",
            resourceType: "auth_session",
            resourceId: sessionId,
            clinicId: null,
            metadata: { provider: "google", isNewPatient },
          });

          setRefreshCookie(reply, deps.env, refreshToken);

          // Privileged roles still go through mandatory 2FA TOTP verification
          if (PRIVILEGED_ROLES.has(user.role)) {
            const [totpRow] = await withDbContext(
              {
                userId: "00000000-0000-0000-0000-000000000000",
                role: "PLATFORM_ADMIN",
              },
              async (tx) =>
                tx
                  .select({
                    isEnabled: userTotpSecrets.isEnabled,
                    isVerified: userTotpSecrets.isVerified,
                  })
                  .from(userTotpSecrets)
                  .where(eq(userTotpSecrets.userId, user.id))
                  .limit(1),
            );
            const hasTotp = Boolean(totpRow?.isEnabled && totpRow?.isVerified);
            return reply.redirect(
              `${publicOrigin}${hasTotp ? "/mfa/challenge" : "/mfa/setup"}`,
              302,
            );
          }

          return reply.redirect(`${publicOrigin}${saved.nextPath}`, 302);
        } catch (err) {
          req.log.error({ err }, "Google OAuth callback failed");
          return reply.redirect(
            `${publicOrigin}/login?error=google_failed`,
            302,
          );
        }
      },
    );
  };
}
