import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { and, eq } from "drizzle-orm";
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

const REFRESH_TTL_SECONDS = 7 * 24 * 3600; // 7 days

const PRIVILEGED_ROLES: ReadonlySet<UserRole> = new Set([
  "CLINIC_ADMIN",
  "CLINIC_STAFF",
  "PATIENT_GUIDE",
  "PLATFORM_ADMIN",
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
});

async function resolveAccountIdentitySummary(
  userId: string,
  role: UserRole,
  emailNormalized: string | null,
  envelopeCrypto: PatientEnvelopeCrypto,
): Promise<{
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  emailNotificationsOptIn: boolean;
  shouldPromptForEmail: boolean;
}> {
  if (role !== "PATIENT") {
    return {
      email: emailNormalized,
      firstName: null,
      lastName: null,
      phone: null,
      emailNotificationsOptIn: false,
      shouldPromptForEmail: false,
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

    return {
      email: emailNormalized,
      firstName,
      lastName,
      phone,
      emailNotificationsOptIn: profile.emailNotificationsOptIn,
      shouldPromptForEmail:
        emailNormalized === null && profile.emailPromptDismissedAt === null,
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
            email: z.preprocess(
              (val) =>
                typeof val === "string" && val.trim() === "" ? undefined : val,
              z.string().trim().email().max(254).nullable().optional(),
            ),
            preferredLocale: z.enum(["en", "fr", "de", "tr"]).default("en"),
            countryCode: z.string().length(2).toUpperCase().default("DE"),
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

        const firstName = request.body.firstName.trim();
        const lastName = request.body.lastName.trim();
        const phoneNormalized = request.body.phone;
        const phoneBlindIdx = computeBlindIndex(
          phoneNormalized,
          deps.env.SYC_BLIND_INDEX_PEPPER_HEX,
        );

        const emailNormalized = request.body.email
          ? request.body.email.trim().toLowerCase()
          : null;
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
          { userId, role: "PATIENT" },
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

            if (emailBlindIdx) {
              const existingEmail = await tx
                .select({ id: users.id })
                .from(users)
                .where(eq(users.emailBlindIdx, emailBlindIdx))
                .limit(1);

              if (existingEmail[0]) {
                throw new ConflictError(
                  "An account with this email already exists",
                  "EMAIL_ALREADY_REGISTERED",
                );
              }
            }

            await tx.insert(users).values({
              id: userId,
              role: "PATIENT",
              emailNormalized,
              emailBlindIdx,
              phoneBlindIdx,
              passwordHash,
              isActive: true,
            });

            await tx.insert(patientProfiles).values({
              id: patientProfileId,
              userId,
              ...encryptedPhi,
              phoneBlindIdx,
              preferredLocale: request.body.preferredLocale,
              countryCode: request.body.countryCode,
              emailNotificationsOptIn: false,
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
              metadata: { hasEmail: emailNormalized !== null },
            });

            return { userId };
          },
        );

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
          role: "PATIENT",
          cid: null,
          mfa: false,
          sid: sessionId,
        });

        setRefreshCookie(reply, deps.env, rawRefreshToken);

        return reply.code(201).send({
          accessToken,
          user: {
            id: created.userId,
            role: "PATIENT",
            clinicId: null,
            mfaRequired: false,
            mfaEnrolled: false,
            mfaVerified: false,
            email: emailNormalized,
            firstName,
            lastName,
            phone: phoneNormalized,
            emailNotificationsOptIn: false,
            shouldPromptForEmail: emailNormalized === null,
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
                  ? eq(users.emailBlindIdx, targetBlindIdx)
                  : eq(users.phoneBlindIdx, targetBlindIdx),
              )
              .limit(1);

            if (!user) return null;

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

            // Rotate atomically
            await tx.insert(userSessions).values({
              id: newSessionId,
              userId: user.id,
              refreshTokenHash: newRefreshHash,
              familyId: session.familyId,
              mfaVerified: session.mfaVerified,
              expiresAt: new Date(Date.now() + REFRESH_TTL_SECONDS * 1000),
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
        );

        const accessToken = await deps.jwtService.signAccessToken({
          sub: outcome.user.id,
          role: outcome.user.role,
          cid: outcome.clinicId,
          mfa: outcome.mfaVerified,
          sid: newSessionId,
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
        const { mfaEnrolled, emailNormalized } = await withDbContext(
          {
            userId: "00000000-0000-0000-0000-000000000000",
            role: "PLATFORM_ADMIN",
          },
          async (tx) => {
            const [user] = await tx
              .select({ emailNormalized: users.emailNormalized })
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
            };
          },
        );

        const identitySummary = await resolveAccountIdentitySummary(
          actor.userId,
          actor.role,
          emailNormalized,
          deps.envelopeCrypto,
        );

        return {
          id: actor.userId,
          role: actor.role,
          clinicId: actor.clinicId,
          mfaRequired: PRIVILEGED_ROLES.has(actor.role),
          mfaEnrolled,
          mfaVerified: actor.mfa,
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
            userId: "00000000-0000-0000-0000-000000000000",
            role: "PLATFORM_ADMIN",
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
            userId: "00000000-0000-0000-0000-000000000000",
            role: "PLATFORM_ADMIN",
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
            userId: "00000000-0000-0000-0000-000000000000",
            role: "PLATFORM_ADMIN",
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
  };
}
