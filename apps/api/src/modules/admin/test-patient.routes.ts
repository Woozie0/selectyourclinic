import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { and, count, desc, eq, isNull, like } from "drizzle-orm";
import { z } from "zod";
import type { AppEnv } from "../../config/env.js";
import { withDbContext } from "../../db/client.js";
import {
  conciergeThreads,
  consultantMessages,
  guideAssignments,
  matches,
  medicalFiles,
  messages,
  patientConsents,
  patientDataKeys,
  patientProfiles,
  qualificationSubmissions,
  userSessions,
  users,
  userTotpSecrets,
} from "../../db/schema.js";
import { getValkey } from "../../infra/valkey.js";
import type { EdDsaJwtService } from "../../security/auth/jwt.js";
import { hashPassword } from "../../security/auth/password.js";
import {
  computeBlindIndex,
  PatientDataShreddedError,
  type PatientEnvelopeCrypto,
} from "../../security/crypto/index.js";
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from "../../security/errors.js";
import type { createAuthGuards } from "../../security/http-guards.js";
import { writeAuditLog } from "../audit/audit.service.js";

const TEST_SESSION_TTL_SECONDS = 2 * 3600; // 2 hours
const ADMIN_REFRESH_TTL_SECONDS = 7 * 24 * 3600; // 7 days

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function generateOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

function getRefreshCookieConfig(env: AppEnv) {
  return {
    name: env.COOKIE_SECURE ? "__Host-syc_refresh" : "syc_refresh",
    path: env.COOKIE_SECURE ? "/" : "/api/v1/auth",
    secure: env.COOKIE_SECURE,
  };
}

function getAdminReturnCookieConfig(env: AppEnv) {
  return {
    name: env.COOKIE_SECURE ? "__Host-syc_admin_return" : "syc_admin_return",
    path: "/",
    secure: env.COOKIE_SECURE,
  };
}

function makeTestCaseReference(patientProfileId: string): string {
  return `SYCT-${patientProfileId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
}

function testEmailPrefixForAdmin(adminUserId: string): string {
  return `test-patient+${adminUserId.replace(/-/g, "").slice(0, 8)}-`;
}

function sanitizeRedirectPath(raw: string | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) {
    return "/discover";
  }
  if (
    raw.startsWith("/admin") ||
    raw.startsWith("/clinic-portal") ||
    raw.startsWith("/guide-portal")
  ) {
    return "/discover";
  }
  return raw;
}

const TestPatientSummarySchema = z.object({
  userId: z.string().uuid(),
  patientProfileId: z.string().uuid(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  caseReference: z.string(),
  isActive: z.boolean(),
  isShredded: z.boolean(),
  journeyStage: z.enum([
    "NEW",
    "ONBOARDING",
    "MATCHED",
    "CHATTING",
    "DEACTIVATED",
  ]),
  qualificationsCount: z.number().int(),
  matchesCount: z.number().int(),
  messagesCount: z.number().int(),
  vaultFilesCount: z.number().int(),
  createdAt: z.string(),
});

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
  isAdminPreview: z.boolean(),
  caseReference: z.string().nullable(),
});

export interface AdminTestPatientPluginDeps {
  env: AppEnv;
  jwtService: EdDsaJwtService;
  envelopeCrypto: PatientEnvelopeCrypto;
  guards: ReturnType<typeof createAuthGuards>;
}

export function createAdminTestPatientRoutes(
  deps: AdminTestPatientPluginDeps,
): FastifyPluginAsyncZod {
  return async (app) => {
    const valkey = getValkey();
    const refreshCfg = getRefreshCookieConfig(deps.env);
    const adminReturnCfg = getAdminReturnCookieConfig(deps.env);

    const adminOnly = [
      deps.guards.requireAuth,
      deps.guards.requireMfaForPrivilegedRoles,
      deps.guards.requireRoles(["PLATFORM_ADMIN", "SUPER_ADMIN"]),
    ];

    async function provisionFreshTestPatient(adminUserId: string) {
      const shortTag = randomBytes(3).toString("hex");
      const emailNormalized = `${testEmailPrefixForAdmin(adminUserId)}${shortTag}@test.selectyourclinic.local`;
      const emailBlindIdx = computeBlindIndex(
        emailNormalized,
        deps.env.SYC_BLIND_INDEX_PEPPER_HEX,
      );
      const syntheticDigits = String(
        1000000 + (parseInt(shortTag, 16) % 8999999),
      );
      const phoneE164 = `+90500${syntheticDigits}`;
      const phoneBlindIdx = computeBlindIndex(
        phoneE164,
        deps.env.SYC_BLIND_INDEX_PEPPER_HEX,
      );
      const passwordHash = await hashPassword(
        randomBytes(24).toString("base64url"),
      );

      const newUserId = randomUUID();
      const newProfileId = randomUUID();
      const { plaintextKey: dek, wrapped } =
        await deps.envelopeCrypto.generateWrappedForPatient(newProfileId);
      const encryptedPhi = deps.envelopeCrypto.encryptPhiWithDek(
        newProfileId,
        dek,
        {
          firstName: "Test",
          lastName: "Patient",
          phone: phoneE164,
        },
      );
      dek.fill(0);

      await withDbContext(
        { userId: adminUserId, role: "PLATFORM_ADMIN" },
        async (tx) => {
          await tx.insert(users).values({
            id: newUserId,
            role: "PATIENT",
            emailNormalized,
            emailBlindIdx,
            phoneBlindIdx,
            passwordHash,
            isActive: true,
            isTestAccount: true,
          });

          await tx.insert(patientProfiles).values({
            id: newProfileId,
            userId: newUserId,
            ...encryptedPhi,
            phoneBlindIdx,
            preferredLocale: "en",
            countryCode: "GB",
            emailNotificationsOptIn: false,
            emailPromptDismissedAt: new Date(),
          });

          await deps.envelopeCrypto.saveWrappedPatientKey(
            tx,
            newProfileId,
            wrapped,
          );
        },
      );

      return {
        userId: newUserId,
        patientProfileId: newProfileId,
        email: emailNormalized,
        phone: phoneE164,
        caseReference: makeTestCaseReference(newProfileId),
      };
    }

    async function loadLatestTestPatientForAdmin(adminUserId: string) {
      const prefixPattern = `${testEmailPrefixForAdmin(adminUserId)}%`;

      return withDbContext(
        { userId: adminUserId, role: "PLATFORM_ADMIN" },
        async (tx) => {
          const [userRow] = await tx
            .select()
            .from(users)
            .where(
              and(
                eq(users.isTestAccount, true),
                eq(users.role, "PATIENT"),
                like(users.emailNormalized, prefixPattern),
              ),
            )
            .orderBy(desc(users.createdAt))
            .limit(1);

          if (!userRow) return null;

          const [profile] = await tx
            .select()
            .from(patientProfiles)
            .where(eq(patientProfiles.userId, userRow.id))
            .limit(1);

          if (!profile) return null;

          const [dekRow] = await tx
            .select({ shreddedAt: patientDataKeys.shreddedAt })
            .from(patientDataKeys)
            .where(eq(patientDataKeys.patientId, profile.id))
            .limit(1);

          const isShredded =
            Boolean(dekRow?.shreddedAt) || profile.deletedAt !== null;

          let phone: string | null = null;
          if (!isShredded) {
            try {
              const phi = await deps.envelopeCrypto.decryptPhi(
                tx,
                profile.id,
                profile,
              );
              phone = phi.phone;
            } catch (err) {
              if (!(err instanceof PatientDataShreddedError)) {
                throw err;
              }
            }
          }

          const [qualRow, matchRow, msgRow, consultMsgRow, fileRow] =
            await Promise.all([
              tx
                .select({ cnt: count() })
                .from(qualificationSubmissions)
                .where(eq(qualificationSubmissions.patientId, profile.id)),
              tx
                .select({ cnt: count() })
                .from(matches)
                .where(eq(matches.patientId, profile.id)),
              tx
                .select({ cnt: count() })
                .from(messages)
                .where(eq(messages.patientId, profile.id)),
              tx
                .select({ cnt: count() })
                .from(consultantMessages)
                .where(eq(consultantMessages.patientId, profile.id)),
              tx
                .select({ cnt: count() })
                .from(medicalFiles)
                .where(
                  and(
                    eq(medicalFiles.patientId, profile.id),
                    isNull(medicalFiles.deletedAt),
                  ),
                ),
            ]);

          const qualificationsCount = Number(qualRow[0]?.cnt ?? 0);
          const matchesCount = Number(matchRow[0]?.cnt ?? 0);
          const messagesCount =
            Number(msgRow[0]?.cnt ?? 0) + Number(consultMsgRow[0]?.cnt ?? 0);
          const vaultFilesCount = Number(fileRow[0]?.cnt ?? 0);

          let journeyStage:
            | "NEW"
            | "ONBOARDING"
            | "MATCHED"
            | "CHATTING"
            | "DEACTIVATED" = "NEW";
          if (!userRow.isActive || isShredded) {
            journeyStage = "DEACTIVATED";
          } else if (messagesCount > 0) {
            journeyStage = "CHATTING";
          } else if (matchesCount > 0) {
            journeyStage = "MATCHED";
          } else if (qualificationsCount > 0 || vaultFilesCount > 0) {
            journeyStage = "ONBOARDING";
          }

          return {
            userId: userRow.id,
            patientProfileId: profile.id,
            email: userRow.emailNormalized,
            phone,
            caseReference: makeTestCaseReference(profile.id),
            isActive: userRow.isActive,
            isShredded,
            journeyStage,
            qualificationsCount,
            matchesCount,
            messagesCount,
            vaultFilesCount,
            createdAt: userRow.createdAt.toISOString(),
          };
        },
      );
    }

    async function wipeTestPatientData(
      adminUserId: string,
      testUserId: string,
      testProfileId: string,
    ) {
      await withDbContext(
        { userId: adminUserId, role: "PLATFORM_ADMIN" },
        async (tx) => {
          // Double-check server-side that target is strictly a test account
          const [target] = await tx
            .select({ id: users.id, isTestAccount: users.isTestAccount })
            .from(users)
            .where(eq(users.id, testUserId))
            .limit(1);

          if (!target || !target.isTestAccount) {
            throw new ForbiddenError(
              "Cannot reset a real patient account",
              "REAL_PATIENT_IMPERSONATION_FORBIDDEN",
            );
          }

          await tx
            .delete(consultantMessages)
            .where(eq(consultantMessages.patientId, testProfileId));
          await tx
            .delete(guideAssignments)
            .where(eq(guideAssignments.patientId, testProfileId));
          await tx
            .delete(messages)
            .where(eq(messages.patientId, testProfileId));
          await tx
            .delete(matches)
            .where(eq(matches.patientId, testProfileId));
          await tx
            .delete(qualificationSubmissions)
            .where(eq(qualificationSubmissions.patientId, testProfileId));
          await tx
            .delete(patientConsents)
            .where(eq(patientConsents.patientId, testProfileId));
          await tx
            .delete(medicalFiles)
            .where(eq(medicalFiles.patientId, testProfileId));
          await tx
            .delete(conciergeThreads)
            .where(eq(conciergeThreads.patientId, testProfileId));
        },
      );
    }

    // -------------------------------------------------------------------------
    // GET /api/v1/admin/test-patient/status
    // -------------------------------------------------------------------------
    app.get(
      "/status",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin / Test Mode"],
          summary: "Get the current admin's isolated test patient summary",
          response: {
            200: z.object({
              testPatient: TestPatientSummarySchema.nullable(),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const summary = await loadLatestTestPatientForAdmin(actor.userId);
        return { testPatient: summary };
      },
    );

    // -------------------------------------------------------------------------
    // POST /api/v1/admin/test-patient/session
    // -------------------------------------------------------------------------
    app.post(
      "/session",
      {
        preHandler: [...adminOnly, deps.guards.requireCsrfProtection],
        schema: {
          tags: ["Admin / Test Mode"],
          summary:
            "Start a real patient-scoped session on an isolated test account (never real patients)",
          body: z
            .object({
              redirectTo: z.string().max(200).optional(),
              createFresh: z.boolean().optional().default(false),
              targetUserId: z.string().uuid().optional(),
            })
            .nullish(),
          response: {
            200: z.object({
              accessToken: z.string(),
              redirectTo: z.string(),
              user: AuthUserSummarySchema,
            }),
          },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        const body = (request.body ?? {}) as {
          redirectTo?: string;
          createFresh?: boolean;
          targetUserId?: string;
        };
        const redirectTo = sanitizeRedirectPath(body.redirectTo);

        // Strict server-side anti-impersonation check if targetUserId is ever passed
        if (body.targetUserId) {
          const target = await withDbContext(
            { userId: actor.userId, role: "PLATFORM_ADMIN" },
            async (tx) => {
              const [u] = await tx
                .select({
                  id: users.id,
                  isTestAccount: users.isTestAccount,
                  isActive: users.isActive,
                })
                .from(users)
                .where(eq(users.id, body.targetUserId!))
                .limit(1);
              return u ?? null;
            },
          );
          if (!target || !target.isTestAccount) {
            throw new ForbiddenError(
              "Impersonating real patient accounts is strictly forbidden",
              "REAL_PATIENT_IMPERSONATION_FORBIDDEN",
            );
          }
        }

        // Reuse active test patient or provision a fresh disposable one
        let existing = body.createFresh
          ? null
          : await loadLatestTestPatientForAdmin(actor.userId);

        let targetPatient: {
          userId: string;
          patientProfileId: string;
          email: string | null;
          phone: string | null;
          caseReference: string;
        };

        if (existing && existing.isActive && !existing.isShredded) {
          targetPatient = {
            userId: existing.userId,
            patientProfileId: existing.patientProfileId,
            email: existing.email,
            phone: existing.phone,
            caseReference: existing.caseReference,
          };
        } else {
          targetPatient = await provisionFreshTestPatient(actor.userId);
        }

        // 1. Preserve verified Admin identity in a signed HttpOnly return cookie (TTL 2h)
        const adminReturnToken = await deps.jwtService.signAdminReturnToken({
          adminUserId: actor.userId,
          adminSessionId: actor.sessionId,
          mfa: actor.mfa,
        });

        reply.setCookie(adminReturnCfg.name, adminReturnToken, {
          httpOnly: true,
          sameSite: "lax",
          secure: adminReturnCfg.secure,
          path: adminReturnCfg.path,
          maxAge: TEST_SESSION_TTL_SECONDS,
        });
        reply.setCookie("syc_has_admin_return", "1", {
          httpOnly: false,
          sameSite: "lax",
          secure: adminReturnCfg.secure,
          path: "/",
          maxAge: TEST_SESSION_TTL_SECONDS,
        });

        // 2. Issue a real patient-scoped session (2h TTL) so FORCE RLS behaves identically to a real patient
        const testSessionId = randomUUID();
        const familyId = randomUUID();
        const rawRefreshToken = generateOpaqueToken();
        const refreshHash = sha256Hex(rawRefreshToken);

        await withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            await tx.insert(userSessions).values({
              id: testSessionId,
              userId: targetPatient.userId,
              refreshTokenHash: refreshHash,
              familyId,
              mfaVerified: false,
              impersonatedByAdminId: actor.userId,
              expiresAt: new Date(
                Date.now() + TEST_SESSION_TTL_SECONDS * 1000,
              ),
            });

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PLATFORM_ADMIN",
              action: "TEST_PATIENT_SESSION_START",
              resourceType: "patient_profile",
              resourceId: targetPatient.patientProfileId,
              metadata: {
                testUserId: targetPatient.userId,
                caseReference: targetPatient.caseReference,
                createFresh: Boolean(body.createFresh),
              },
            });
          },
        );

        const accessToken = await deps.jwtService.signAccessToken(
          {
            sub: targetPatient.userId,
            role: "PATIENT",
            cid: null,
            mfa: false,
            sid: testSessionId,
            imp: actor.userId,
          },
          "2h",
        );

        reply.setCookie(refreshCfg.name, rawRefreshToken, {
          httpOnly: true,
          sameSite: "strict",
          secure: refreshCfg.secure,
          path: refreshCfg.path,
          maxAge: TEST_SESSION_TTL_SECONDS,
        });
        reply.setCookie("syc_has_session", "1", {
          httpOnly: false,
          sameSite: "lax",
          secure: refreshCfg.secure,
          path: "/",
          maxAge: TEST_SESSION_TTL_SECONDS,
        });

        return reply.code(200).send({
          accessToken,
          redirectTo,
          user: {
            id: targetPatient.userId,
            role: "PATIENT",
            clinicId: null,
            mfaRequired: false,
            mfaEnrolled: false,
            mfaVerified: false,
            email: targetPatient.email,
            firstName: "Test",
            lastName: "Patient",
            phone: targetPatient.phone,
            emailNotificationsOptIn: false,
            shouldPromptForEmail: false,
            isAdminPreview: true,
            caseReference: targetPatient.caseReference,
          },
        });
      },
    );

    // -------------------------------------------------------------------------
    // POST /api/v1/admin/test-patient/reset
    // Works from Admin Console (PLATFORM_ADMIN + MFA) OR from the active Test Mode bar
    // (impersonated PATIENT + valid HttpOnly admin_return cookie).
    // -------------------------------------------------------------------------
    app.post(
      "/reset",
      {
        preHandler: [deps.guards.requireAuth, deps.guards.requireCsrfProtection],
        schema: {
          tags: ["Admin / Test Mode"],
          summary:
            "Wipe only the admin's test patient data (or spawn fresh if shredded)",
          body: z
            .object({
              createFresh: z.boolean().optional().default(false),
            })
            .nullish(),
          response: {
            200: z.object({
              reset: z.literal(true),
              testPatient: TestPatientSummarySchema,
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        let adminUserId: string;

        if (actor.role === "SUPER_ADMIN" || actor.role === "PLATFORM_ADMIN") {
          if (!actor.mfa) {
            throw new ForbiddenError(
              "Two-factor authentication (TOTP) is required",
              "MFA_REQUIRED",
            );
          }
          adminUserId = actor.userId;
        } else if (actor.role === "PATIENT" && actor.impersonatedByAdminId) {
          // Verify signed HttpOnly admin return cookie
          const rawReturn = request.cookies[adminReturnCfg.name];
          if (!rawReturn) {
            throw new ForbiddenError("Missing admin return token");
          }
          let returnClaims;
          try {
            returnClaims =
              await deps.jwtService.verifyAdminReturnToken(rawReturn);
          } catch {
            throw new ForbiddenError("Invalid or expired admin return token");
          }
          if (returnClaims.sub !== actor.impersonatedByAdminId) {
            throw new ForbiddenError("Admin return token mismatch");
          }
          adminUserId = returnClaims.sub;
        } else {
          throw new ForbiddenError(
            "Insufficient role permissions",
            "INSUFFICIENT_ROLE",
          );
        }

        const createFresh = Boolean(request.body?.createFresh);
        const existing = await loadLatestTestPatientForAdmin(adminUserId);

        let resultSummary;
        if (
          !createFresh &&
          existing &&
          existing.isActive &&
          !existing.isShredded
        ) {
          await wipeTestPatientData(
            adminUserId,
            existing.userId,
            existing.patientProfileId,
          );
          resultSummary = (await loadLatestTestPatientForAdmin(adminUserId))!;
        } else {
          await provisionFreshTestPatient(adminUserId);
          resultSummary = (await loadLatestTestPatientForAdmin(adminUserId))!;
        }

        await withDbContext(
          { userId: adminUserId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            await writeAuditLog(tx, {
              actorUserId: adminUserId,
              actorRole: "PLATFORM_ADMIN",
              action: "TEST_PATIENT_RESET",
              resourceType: "patient_profile",
              resourceId: resultSummary.patientProfileId,
              metadata: {
                testUserId: resultSummary.userId,
                caseReference: resultSummary.caseReference,
                createFresh,
              },
            });
          },
        );

        return { reset: true as const, testPatient: resultSummary };
      },
    );

    // -------------------------------------------------------------------------
    // POST /api/v1/admin/test-patient/exit
    // Verifies signed HttpOnly admin return cookie (works even after test patient deletion!)
    // -------------------------------------------------------------------------
    app.post(
      "/exit",
      {
        preHandler: [deps.guards.requireCsrfProtection],
        schema: {
          tags: ["Admin / Test Mode"],
          summary:
            "Exit Test Mode, revoke test session, and restore verified Admin session",
          response: {
            200: z.object({
              accessToken: z.string(),
              redirectTo: z.string(),
              user: AuthUserSummarySchema,
            }),
          },
        },
      },
      async (request, reply) => {
        const rawReturn = request.cookies[adminReturnCfg.name];
        if (!rawReturn) {
          throw new ForbiddenError(
            "No active Admin Test Mode session to exit",
            "NO_ADMIN_RETURN_SESSION",
          );
        }

        let returnClaims;
        try {
          returnClaims =
            await deps.jwtService.verifyAdminReturnToken(rawReturn);
        } catch {
          reply.clearCookie(adminReturnCfg.name, {
            httpOnly: true,
            sameSite: "lax",
            secure: adminReturnCfg.secure,
            path: adminReturnCfg.path,
          });
          reply.clearCookie("syc_has_admin_return", {
            httpOnly: false,
            sameSite: "lax",
            secure: adminReturnCfg.secure,
            path: "/",
          });
          throw new UnauthorizedError("Admin return session expired");
        }

        // Verify the admin account is still active and still PLATFORM_ADMIN
        const adminLookup = await withDbContext(
          {
            userId: "00000000-0000-0000-0000-000000000000",
            role: "PLATFORM_ADMIN",
          },
          async (tx) => {
            const [adminUser] = await tx
              .select()
              .from(users)
              .where(eq(users.id, returnClaims.sub))
              .limit(1);
            if (
              !adminUser ||
              !adminUser.isActive ||
              (adminUser.role !== "SUPER_ADMIN" &&
                adminUser.role !== "PLATFORM_ADMIN")
            ) {
              return null;
            }
            const [totp] = await tx
              .select({
                isEnabled: userTotpSecrets.isEnabled,
                isVerified: userTotpSecrets.isVerified,
              })
              .from(userTotpSecrets)
              .where(eq(userTotpSecrets.userId, adminUser.id))
              .limit(1);
            return {
              adminUser,
              mfaEnrolled: Boolean(totp?.isEnabled && totp?.isVerified),
            };
          },
        );

        if (!adminLookup) {
          throw new ForbiddenError("Admin account is no longer active");
        }

        // Revoke current test patient refresh token if present
        const currentRefresh = request.cookies[refreshCfg.name];
        const restoredSessionId = randomUUID();
        const restoredFamilyId = randomUUID();
        const restoredRawRefresh = generateOpaqueToken();
        const restoredRefreshHash = sha256Hex(restoredRawRefresh);

        const revokedTestSids = await withDbContext(
          { userId: adminLookup.adminUser.id, role: "PLATFORM_ADMIN" },
          async (tx) => {
            const revoked: string[] = [];
            if (currentRefresh) {
              const rows = await tx
                .update(userSessions)
                .set({ revokedAt: new Date() })
                .where(
                  and(
                    eq(userSessions.refreshTokenHash, sha256Hex(currentRefresh)),
                    eq(
                      userSessions.impersonatedByAdminId,
                      adminLookup.adminUser.id,
                    ),
                  ),
                )
                .returning({ id: userSessions.id });
              for (const r of rows) revoked.push(r.id);
            }

            await tx.insert(userSessions).values({
              id: restoredSessionId,
              userId: adminLookup.adminUser.id,
              refreshTokenHash: restoredRefreshHash,
              familyId: restoredFamilyId,
              mfaVerified: returnClaims.mfa,
              expiresAt: new Date(
                Date.now() + ADMIN_REFRESH_TTL_SECONDS * 1000,
              ),
            });

            await writeAuditLog(tx, {
              actorUserId: adminLookup.adminUser.id,
              actorRole: "PLATFORM_ADMIN",
              action: "TEST_PATIENT_SESSION_EXIT",
              resourceType: "auth_session",
              resourceId: restoredSessionId,
            });

            return revoked;
          },
        );

        for (const sid of revokedTestSids) {
          await valkey.set(`session:revoked:${sid}`, "1", "EX", 900);
        }

        const restoredRole = adminLookup.adminUser.role as
          | "PLATFORM_ADMIN"
          | "SUPER_ADMIN";

        const adminAccessToken = await deps.jwtService.signAccessToken({
          sub: adminLookup.adminUser.id,
          role: restoredRole,
          cid: null,
          mfa: returnClaims.mfa,
          sid: restoredSessionId,
        });

        // Clear admin return cookies & restore admin refresh cookie
        reply.clearCookie(adminReturnCfg.name, {
          httpOnly: true,
          sameSite: "lax",
          secure: adminReturnCfg.secure,
          path: adminReturnCfg.path,
        });
        reply.clearCookie("syc_has_admin_return", {
          httpOnly: false,
          sameSite: "lax",
          secure: adminReturnCfg.secure,
          path: "/",
        });
        reply.setCookie(refreshCfg.name, restoredRawRefresh, {
          httpOnly: true,
          sameSite: "strict",
          secure: refreshCfg.secure,
          path: refreshCfg.path,
          maxAge: ADMIN_REFRESH_TTL_SECONDS,
        });
        reply.setCookie("syc_has_session", "1", {
          httpOnly: false,
          sameSite: "lax",
          secure: refreshCfg.secure,
          path: "/",
          maxAge: ADMIN_REFRESH_TTL_SECONDS,
        });

        return reply.code(200).send({
          accessToken: adminAccessToken,
          redirectTo: "/admin/patient-preview",
          user: {
            id: adminLookup.adminUser.id,
            role: restoredRole,
            clinicId: null,
            mfaRequired: true,
            mfaEnrolled: adminLookup.mfaEnrolled,
            mfaVerified: returnClaims.mfa,
            email: adminLookup.adminUser.emailNormalized,
            firstName: null,
            lastName: null,
            phone: null,
            emailNotificationsOptIn: false,
            shouldPromptForEmail: false,
            isAdminPreview: false,
            caseReference: null,
          },
        });
      },
    );
  };
}
