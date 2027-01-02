import { createHash, randomUUID } from "node:crypto";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { and, count, desc, eq, gte, isNull, lte, ne, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { AppEnv } from "../../config/env.js";
import { withDbContext } from "../../db/client.js";
import {
  adminNotifications,
  auditLogs,
  b2bPlans,
  clinicKnowledgeEntries,
  clinicMembers,
  clinicOffers,
  clinics,
  clinicSubscriptions,
  creditLedger,
  guideAssignments,
  matches,
  patientGuides,
  patientProfiles,
  pendingAdminActions,
  userSessions,
  users,
  userTotpSecrets,
} from "../../db/schema.js";
import { getValkey } from "../../infra/valkey.js";
import { BadRequestError, ConflictError, NotFoundError } from "../../security/errors.js";
import type { createAuthGuards } from "../../security/http-guards.js";
import { resolvePublicMediaUrl } from "../../storage/public-media-url.js";
import { writeAuditLog } from "../audit/audit.service.js";
import {
  assertNotSuperAdminPromotion,
  assertNotSuperAdminTarget,
  classifyAdminMutation,
  formatAdminActionSummary,
  queueAdminActionForApproval,
} from "./maker-checker.service.js";
import {
  adminEventBus,
  canReceiveAdminEvent,
  emitAdminEvent,
  type AdminRealtimeEvent,
} from "../../services/adminRealtime.js";
import { ForbiddenError } from "../../security/errors.js";

export function createAdminRoutes(
  guards: ReturnType<typeof createAuthGuards>,
  env?: AppEnv,
): FastifyPluginAsyncZod {
  return async (app) => {
    const adminRead = [
      guards.requireAuth,
      guards.requireMfaForPrivilegedRoles,
      guards.requireRoles(["PLATFORM_ADMIN", "SUPER_ADMIN"]),
    ];

    const superAdminOnly = [
      guards.requireAuth,
      guards.requireMfaForPrivilegedRoles,
      guards.requireRoles(["SUPER_ADMIN"]),
    ];

    // Centralized fail-closed Maker-Checker + Target Shield preHandler for ALL
    // mutating routes (`POST`, `PUT`, `PATCH`, `DELETE`) under `/api/v1/admin/*`.
    const makerCheckerGuard = async (
      request: import("fastify").FastifyRequest,
      reply: import("fastify").FastifyReply,
    ) => {
      const method = request.method.toUpperCase();
      if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
        return;
      }

      const actor = request.actor;
      if (!actor) {
        throw new ForbiddenError("Authentication required");
      }

      const routePattern =
        request.routeOptions?.url ?? request.url.split("?")[0] ?? "";
      const params = (request.params ?? {}) as Record<string, string | undefined>;
      const body = (request.body ?? {}) as Record<string, unknown>;
      const meta = classifyAdminMutation(method, routePattern, params);

      // 1. Block any attempt to assign SUPER_ADMIN role via API (single-founder lock)
      await assertNotSuperAdminPromotion(actor, body.role, {
        routePath: routePattern,
        method,
        targetId: meta.targetId,
      });

      // 2. Target Shield: block regular ADMIN from targeting SUPER_ADMIN (+ CRITICAL audit log)
      if (meta.targetUserId) {
        await assertNotSuperAdminTarget(actor, meta.targetUserId, {
          routePath: routePattern,
          method,
          attemptedAction: meta.actionType,
        });
      }

      // 3. SUPER_ADMIN with verified TOTP executes directly
      if (actor.role === "SUPER_ADMIN") {
        if (!actor.mfa) {
          throw new ForbiddenError(
            "Two-factor authentication (TOTP) is required",
            "MFA_REQUIRED",
          );
        }
        return;
      }

      // 4. Regular PLATFORM_ADMIN: strictly READ-ONLY on production state.
      //    Queue validated payload for SUPER_ADMIN approval and return 202 Accepted.
      if (actor.role === "PLATFORM_ADMIN") {
        const queued = await queueAdminActionForApproval(actor, {
          method,
          routePath: routePattern,
          actionType: meta.actionType,
          targetResource: meta.targetResource,
          targetId: meta.targetId,
          payloadJson: {
            params,
            body,
          },
        });
        return reply.code(202).send(queued);
      }

      // 5. Fail-closed for any unexpected role
      throw new ForbiddenError("Insufficient role permissions", "INSUFFICIENT_ROLE");
    };

    const adminOnly = [...adminRead, makerCheckerGuard];

    // Emit live directory refresh signals after direct SUPER_ADMIN mutations succeed (200/201)
    app.addHook("onResponse", async (request, reply) => {
      const method = request.method.toUpperCase();
      if (
        (method === "POST" ||
          method === "PUT" ||
          method === "PATCH" ||
          method === "DELETE") &&
        (reply.statusCode === 200 || reply.statusCode === 201)
      ) {
        const pattern = (request.routeOptions?.url ?? "").replace(
          /^\/api\/v1\/admin/,
          "",
        );
        if (pattern.startsWith("/users")) {
          emitAdminEvent({ audience: "ALL_ADMINS", type: "users_updated" });
        } else if (pattern.startsWith("/clinics")) {
          emitAdminEvent({ audience: "ALL_ADMINS", type: "clinics_updated" });
        } else if (pattern.startsWith("/matches")) {
          emitAdminEvent({ audience: "ALL_ADMINS", type: "matches_updated" });
        }
      }
    });

    // Track active admin SSE streams for clean shutdown
    const activeAdminStreams = new Set<() => void>();
    app.addHook("onClose", async () => {
      for (const closeFn of activeAdminStreams) {
        closeFn();
      }
      activeAdminStreams.clear();
    });

    // -------------------------------------------------------------------------
    // GET /api/v1/admin/events — Authenticated Server-Sent Events stream
    // Uses HttpOnly refresh session cookie (or Bearer header) strictly for
    // MFA-verified PLATFORM_ADMIN / SUPER_ADMIN; returns 403 for everyone else.
    // -------------------------------------------------------------------------
    app.get(
      "/events",
      {
        schema: {
          tags: ["Admin"],
          summary: "Real-time Admin Console Server-Sent Events stream",
        },
      },
      async (request, reply) => {
        let subscriber: {
          userId: string;
          role: "PLATFORM_ADMIN" | "SUPER_ADMIN";
        } | null = null;

        // 1. Try Bearer token if provided
        if (request.headers.authorization?.startsWith("Bearer ")) {
          try {
            await (guards.requireAuth as unknown as (
              req: typeof request,
              rep: typeof reply,
            ) => Promise<void>)(request, reply);
            const actor = request.actor;
            if (
              actor &&
              actor.mfa &&
              (actor.role === "PLATFORM_ADMIN" || actor.role === "SUPER_ADMIN")
            ) {
              subscriber = { userId: actor.userId, role: actor.role };
            }
          } catch {
            subscriber = null;
          }
        }

        // 2. Authenticate via HttpOnly refresh session cookie (standard EventSource path)
        if (!subscriber) {
          const cookieName = env?.COOKIE_SECURE
            ? "__Host-syc_refresh"
            : "syc_refresh";
          const rawCookie =
            request.cookies[cookieName] ??
            request.cookies["__Host-syc_refresh"] ??
            request.cookies["syc_refresh"];

          if (rawCookie) {
            const refreshHash = createHash("sha256")
              .update(rawCookie, "utf8")
              .digest("hex");

            const sessionUser = await withDbContext(
              {
                userId: "00000000-0000-4000-8000-000000000000",
                role: "PLATFORM_ADMIN",
              },
              async (tx) => {
                const [row] = await tx
                  .select({
                    sessionId: userSessions.id,
                    mfaVerified: userSessions.mfaVerified,
                    userId: users.id,
                    role: users.role,
                    isActive: users.isActive,
                  })
                  .from(userSessions)
                  .innerJoin(users, eq(userSessions.userId, users.id))
                  .where(
                    and(
                      eq(userSessions.refreshTokenHash, refreshHash),
                      isNull(userSessions.revokedAt),
                      gte(userSessions.expiresAt, new Date()),
                    ),
                  )
                  .limit(1);
                return row ?? null;
              },
            );

            if (
              sessionUser &&
              sessionUser.isActive &&
              sessionUser.mfaVerified &&
              (sessionUser.role === "PLATFORM_ADMIN" ||
                sessionUser.role === "SUPER_ADMIN")
            ) {
              const isRevoked = await getValkey().get(
                `session:revoked:${sessionUser.sessionId}`,
              );
              if (isRevoked === null) {
                subscriber = {
                  userId: sessionUser.userId,
                  role: sessionUser.role,
                };
              }
            }
          }
        }

        if (!subscriber) {
          throw new ForbiddenError(
            "Admin real-time stream requires an authenticated admin session",
            "ADMIN_SSE_FORBIDDEN",
          );
        }

        const verifiedSubscriber = subscriber;
        reply.hijack();
        const raw = reply.raw;
        raw.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });
        raw.write(`event: ready\ndata: ${JSON.stringify({ ok: true })}\n\n`);

        const onEvent = (event: AdminRealtimeEvent) => {
          if (raw.writableEnded) return;
          if (!canReceiveAdminEvent(verifiedSubscriber, event)) return;
          const payload = JSON.stringify({
            type: event.type,
            ...(event.payload ?? {}),
            timestamp: event.timestamp,
          });
          raw.write(`event: ${event.type}\ndata: ${payload}\n\n`);
        };

        adminEventBus.on("admin_event", onEvent);

        const heartbeat = setInterval(() => {
          if (!raw.writableEnded) {
            raw.write(`: heartbeat\n\n`);
          }
        }, 20000);

        const cleanup = () => {
          clearInterval(heartbeat);
          adminEventBus.off("admin_event", onEvent);
          activeAdminStreams.delete(cleanup);
          if (!raw.writableEnded) {
            raw.end();
          }
        };

        activeAdminStreams.add(cleanup);
        request.raw.on("close", cleanup);
      },
    );

    // GET /api/v1/admin/overview — Live platform summary metrics
    app.get(
      "/overview",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary: "Get live platform KPIs for the Platform Admin dashboard",
          response: {
            200: z.object({
              totalUsers: z.number().int(),
              patientsCount: z.number().int(),
              clinicsCount: z.number().int(),
              verifiedClinicsCount: z.number().int(),
              totalMatches: z.number().int(),
              offersSentCount: z.number().int(),
              bookedCount: z.number().int(),
              activeSessionsCount: z.number().int(),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            const [
              totalUsersRow,
              patientsRow,
              clinicsRow,
              verifiedClinicsRow,
              matchesRow,
              offersRow,
              bookedRow,
              sessionsRow,
            ] = await Promise.all([
              tx
                .select({ cnt: count() })
                .from(users)
                .where(eq(users.isTestAccount, false)),
              tx
                .select({ cnt: count() })
                .from(users)
                .where(
                  and(eq(users.role, "PATIENT"), eq(users.isTestAccount, false)),
                ),
              tx.select({ cnt: count() }).from(clinics),
              tx
                .select({ cnt: count() })
                .from(clinics)
                .where(eq(clinics.verificationStatus, "VERIFIED")),
              tx
                .select({ cnt: count() })
                .from(matches)
                .innerJoin(
                  patientProfiles,
                  eq(matches.patientId, patientProfiles.id),
                )
                .innerJoin(users, eq(patientProfiles.userId, users.id))
                .where(eq(users.isTestAccount, false)),
              tx
                .select({ cnt: count() })
                .from(matches)
                .innerJoin(
                  patientProfiles,
                  eq(matches.patientId, patientProfiles.id),
                )
                .innerJoin(users, eq(patientProfiles.userId, users.id))
                .where(
                  and(
                    eq(matches.state, "OFFER_SENT"),
                    eq(users.isTestAccount, false),
                  ),
                ),
              tx
                .select({ cnt: count() })
                .from(matches)
                .innerJoin(
                  patientProfiles,
                  eq(matches.patientId, patientProfiles.id),
                )
                .innerJoin(users, eq(patientProfiles.userId, users.id))
                .where(
                  and(
                    eq(matches.state, "CONSULTATION_BOOKED"),
                    eq(users.isTestAccount, false),
                  ),
                ),
              tx
                .select({ cnt: count() })
                .from(userSessions)
                .innerJoin(users, eq(userSessions.userId, users.id))
                .where(
                  and(
                    gte(userSessions.expiresAt, new Date()),
                    eq(users.isTestAccount, false),
                  ),
                ),
            ]);

            return {
              totalUsers: Number(totalUsersRow[0]?.cnt ?? 0),
              patientsCount: Number(patientsRow[0]?.cnt ?? 0),
              clinicsCount: Number(clinicsRow[0]?.cnt ?? 0),
              verifiedClinicsCount: Number(verifiedClinicsRow[0]?.cnt ?? 0),
              totalMatches: Number(matchesRow[0]?.cnt ?? 0),
              offersSentCount: Number(offersRow[0]?.cnt ?? 0),
              bookedCount: Number(bookedRow[0]?.cnt ?? 0),
              activeSessionsCount: Number(sessionsRow[0]?.cnt ?? 0),
            };
          },
        );
      },
    );

    // GET /api/v1/admin/users — List all platform users with account metadata
    app.get(
      "/users",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary: "List all registered platform users and their account details",
          querystring: z.object({
            role: z
              .enum([
                "PATIENT",
                "CLINIC_ADMIN",
                "CLINIC_STAFF",
                "PATIENT_GUIDE",
                "PLATFORM_ADMIN",
                "SUPER_ADMIN",
              ])
              .optional(),
            limit: z.coerce.number().int().min(1).max(200).default(100),
            offset: z.coerce.number().int().min(0).default(0),
          }),
          response: {
            200: z.object({
              total: z.number().int(),
              items: z.array(
                z.object({
                  id: z.string().uuid(),
                  role: z.enum([
                    "PATIENT",
                    "CLINIC_ADMIN",
                    "CLINIC_STAFF",
                    "PATIENT_GUIDE",
                    "PLATFORM_ADMIN",
                    "SUPER_ADMIN",
                  ]),
                  email: z.string().nullable(),
                  hasPhone: z.boolean(),
                  isActive: z.boolean(),
                  mfaEnabled: z.boolean(),
                  countryCode: z.string().nullable(),
                  preferredLocale: z.string().nullable(),
                  emailNotificationsOptIn: z.boolean(),
                  clinicName: z.string().nullable(),
                  matchesCount: z.number().int(),
                  lastIp: z.string().nullable(),
                  lastCountry: z.string().nullable(),
                  lastRegion: z.string().nullable(),
                  lastCity: z.string().nullable(),
                  lastDeviceType: z.string().nullable(),
                  lastOs: z.string().nullable(),
                  lastBrowser: z.string().nullable(),
                  lastDeviceModel: z.string().nullable(),
                  lastSeenAt: z.string().nullable(),
                  createdAt: z.string(),
                }),
              ),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: actor.role },
          async (tx) => {
            const conditions: SQL[] = [
              eq(users.isTestAccount, false),
              sql`(${users.emailNormalized} IS NULL OR ${users.emailNormalized} NOT LIKE 'erased-%@anonymized.local')`,
            ];
            // Hide SUPER_ADMIN from regular PLATFORM_ADMIN user lists
            if (actor.role !== "SUPER_ADMIN") {
              conditions.push(ne(users.role, "SUPER_ADMIN"));
            }
            if (request.query.role) {
              conditions.push(eq(users.role, request.query.role));
            }
            const whereClause = and(...conditions);

            const [totalRow, userRows, profileRows, totpRows, memberRows, matchCounts] =
              await Promise.all([
                tx
                  .select({ cnt: count() })
                  .from(users)
                  .where(whereClause),
                tx
                  .select()
                  .from(users)
                  .where(whereClause)
                  .orderBy(desc(users.createdAt))
                  .limit(request.query.limit)
                  .offset(request.query.offset),
                tx
                  .select({
                    id: patientProfiles.id,
                    userId: patientProfiles.userId,
                    countryCode: patientProfiles.countryCode,
                    preferredLocale: patientProfiles.preferredLocale,
                    emailNotificationsOptIn:
                      patientProfiles.emailNotificationsOptIn,
                  })
                  .from(patientProfiles),
                tx
                  .select({
                    userId: userTotpSecrets.userId,
                    isEnabled: userTotpSecrets.isEnabled,
                    isVerified: userTotpSecrets.isVerified,
                  })
                  .from(userTotpSecrets),
                tx
                  .select({
                    userId: clinicMembers.userId,
                    clinicName: clinics.name,
                  })
                  .from(clinicMembers)
                  .innerJoin(clinics, eq(clinicMembers.clinicId, clinics.id)),
                tx
                  .select({
                    patientId: matches.patientId,
                    cnt: count(),
                  })
                  .from(matches)
                  .groupBy(matches.patientId),
              ]);

            const profileByUser = new Map(
              profileRows.map((p) => [p.userId, p]),
            );
            const totpByUser = new Map(
              totpRows.map((t) => [t.userId, t.isEnabled && t.isVerified]),
            );
            const clinicByUser = new Map(
              memberRows.map((m) => [m.userId, m.clinicName]),
            );
            const matchesByProfile = new Map(
              matchCounts.map((m) => [m.patientId, Number(m.cnt)]),
            );

            return {
              total: Number(totalRow[0]?.cnt ?? 0),
              items: userRows.map((u) => {
                const prof = profileByUser.get(u.id);
                return {
                  id: u.id,
                  role: u.role,
                  email: u.emailNormalized,
                  hasPhone: Boolean(u.phoneBlindIdx),
                  isActive: u.isActive,
                  mfaEnabled: Boolean(totpByUser.get(u.id)),
                  countryCode: prof?.countryCode ?? null,
                  preferredLocale: prof?.preferredLocale ?? null,
                  emailNotificationsOptIn: Boolean(
                    prof?.emailNotificationsOptIn,
                  ),
                  clinicName: clinicByUser.get(u.id) ?? null,
                  matchesCount: prof ? (matchesByProfile.get(prof.id) ?? 0) : 0,
                  lastIp: actor.role === "SUPER_ADMIN" ? u.lastIp : null,
                  lastCountry: u.lastCountry,
                  lastRegion: u.lastRegion,
                  lastCity: u.lastCity,
                  lastDeviceType: u.lastDeviceType,
                  lastOs: u.lastOs,
                  lastBrowser: u.lastBrowser,
                  lastDeviceModel: u.lastDeviceModel,
                  lastSeenAt: u.lastSeenAt?.toISOString() ?? null,
                  createdAt: u.createdAt.toISOString(),
                };
              }),
            };
          },
        );
      },
    );

    // PATCH /api/v1/admin/users/:userId/status — Activate or suspend a user
    app.patch(
      "/users/:userId/status",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary: "Activate or suspend a user account",
          params: z.object({ userId: z.string().uuid() }),
          body: z.object({
            isActive: z.boolean(),
          }),
          response: {
            200: z.object({
              id: z.string().uuid(),
              isActive: z.boolean(),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        if (request.params.userId === actor.userId && !request.body.isActive) {
          throw new BadRequestError("You cannot suspend your own admin account");
        }
        return withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            const [updated] = await tx
              .update(users)
              .set({
                isActive: request.body.isActive,
                updatedAt: new Date(),
              })
              .where(eq(users.id, request.params.userId))
              .returning({ id: users.id, isActive: users.isActive });

            if (!updated) {
              throw new NotFoundError("User not found");
            }

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PLATFORM_ADMIN",
              action: "ADMIN_USER_STATUS_UPDATED",
              resourceType: "user",
              resourceId: updated.id,
              clinicId: null,
              metadata: { isActive: updated.isActive },
            });

            return updated;
          },
        );
      },
    );

    // GET /api/v1/admin/clinics (all statuses, 0 patient PHI)
    app.get(
      "/clinics",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary:
            "List all clinics with verification status, B2B tier, match count, and credit balance (zero PHI)",
          response: {
            200: z.object({
              items: z.array(
                z.object({
                  id: z.string().uuid(),
                  slug: z.string(),
                  name: z.string(),
                  legalName: z.string(),
                  countryCode: z.string(),
                  city: z.string(),
                  district: z.string(),
                  verificationStatus: z.enum(["PENDING", "VERIFIED", "SUSPENDED"]),
                  logoUrl: z.string().nullable(),
                  logoSurfaceTone: z.enum(["LIGHT", "DARK"]),
                  activePlanTier: z
                    .enum(["VERIFIED", "GROWTH", "PRIORITY"])
                    .nullable(),
                  matchesCount: z.number().int(),
                  creditBalance: z.number().int(),
                  updatedAt: z.string(),
                }),
              ),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const items = await withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            const clinicRows = await tx
              .select()
              .from(clinics)
              .orderBy(clinics.name);

            const matchCounts = await tx
              .select({
                clinicId: matches.clinicId,
                cnt: count(),
              })
              .from(matches)
              .groupBy(matches.clinicId);
            const matchMap = new Map(
              matchCounts.map((m) => [m.clinicId, Number(m.cnt)]),
            );

            const subRows = await tx
              .select({
                clinicId: clinicSubscriptions.clinicId,
                tier: b2bPlans.tier,
                createdAt: clinicSubscriptions.createdAt,
              })
              .from(clinicSubscriptions)
              .innerJoin(b2bPlans, eq(clinicSubscriptions.planId, b2bPlans.id))
              .orderBy(desc(clinicSubscriptions.createdAt));

            const planMap = new Map<
              string,
              "VERIFIED" | "GROWTH" | "PRIORITY"
            >();
            for (const s of subRows) {
              if (!planMap.has(s.clinicId)) {
                planMap.set(s.clinicId, s.tier);
              }
            }

            const ledgerRows = await tx
              .select({
                clinicId: creditLedger.clinicId,
                balanceAfter: creditLedger.balanceAfter,
              })
              .from(creditLedger)
              .orderBy(desc(creditLedger.createdAt), desc(creditLedger.id));

            const creditMap = new Map<string, number>();
            for (const l of ledgerRows) {
              if (!creditMap.has(l.clinicId)) {
                creditMap.set(l.clinicId, l.balanceAfter);
              }
            }

            return clinicRows.map((c) => ({
              id: c.id,
              slug: c.slug,
              name: c.name,
              legalName: c.legalName,
              countryCode: c.countryCode,
              city: c.city,
              district: c.district,
              verificationStatus: c.verificationStatus,
              logoUrl: resolvePublicMediaUrl(c.logoObjectKey),
              logoSurfaceTone: c.logoSurfaceTone,
              activePlanTier: planMap.get(c.id) ?? null,
              matchesCount: matchMap.get(c.id) ?? 0,
              creditBalance: creditMap.get(c.id) ?? 0,
              updatedAt: c.updatedAt.toISOString(),
            }));
          },
        );

        return { items };
      },
    );

    // PATCH /api/v1/admin/clinics/:clinicId/verification
    app.patch(
      "/clinics/:clinicId/verification",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary: "Approve or suspend clinic verification status",
          params: z.object({ clinicId: z.string().uuid() }),
          body: z.object({
            verificationStatus: z.enum(["PENDING", "VERIFIED", "SUSPENDED"]),
            reason: z.string().min(3).max(500).optional(),
          }),
          response: {
            200: z.object({
              id: z.string().uuid(),
              verificationStatus: z.enum(["PENDING", "VERIFIED", "SUSPENDED"]),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            const [updated] = await tx
              .update(clinics)
              .set({
                verificationStatus: request.body.verificationStatus,
                updatedAt: new Date(),
              })
              .where(eq(clinics.id, request.params.clinicId))
              .returning();

            if (!updated) {
              throw new NotFoundError("Clinic not found");
            }

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PLATFORM_ADMIN",
              action: "CLINIC_VERIFICATION_UPDATED",
              resourceType: "clinic",
              resourceId: updated.id,
              clinicId: updated.id,
              metadata: {
                verificationStatus: request.body.verificationStatus,
                reason: request.body.reason ?? null,
              },
            });

            return {
              id: updated.id,
              verificationStatus: updated.verificationStatus,
            };
          },
        );
      },
    );

    // GET /api/v1/admin/audit-logs (SUPER_ADMIN only — read-only paginated supervision, zero PHI)
    app.get(
      "/audit-logs",
      {
        preHandler: superAdminOnly,
        schema: {
          tags: ["Admin"],
          summary:
            "Paginated read-only security audit log explorer with action, role, and date filters",
          querystring: z.object({
            action: z.string().min(1).max(120).optional(),
            actorRole: z.string().min(1).max(60).optional(),
            from: z.string().datetime().optional(),
            to: z.string().datetime().optional(),
            limit: z.coerce.number().int().min(1).max(100).default(30),
            offset: z.coerce.number().int().min(0).default(0),
          }),
          response: {
            200: z.object({
              items: z.array(
                z.object({
                  id: z.string().uuid(),
                  actorUserId: z.string().uuid().nullable(),
                  actorRole: z.string().nullable(),
                  action: z.string(),
                  resourceType: z.string(),
                  resourceId: z.string().uuid().nullable(),
                  clinicId: z.string().uuid().nullable(),
                  metadata: z.record(z.unknown()),
                  createdAt: z.string(),
                }),
              ),
              total: z.number().int(),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const q = request.query;

        return withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            const filters: SQL[] = [];
            if (q.action) filters.push(eq(auditLogs.action, q.action.trim()));
            if (q.actorRole) {
              filters.push(eq(auditLogs.actorRole, q.actorRole.trim()));
            }
            if (q.from) filters.push(gte(auditLogs.createdAt, new Date(q.from)));
            if (q.to) filters.push(lte(auditLogs.createdAt, new Date(q.to)));

            const whereClause = filters.length > 0 ? and(...filters) : undefined;

            const [totalRow] = await tx
              .select({ cnt: count() })
              .from(auditLogs)
              .where(whereClause);

            const rows = await tx
              .select({
                id: auditLogs.id,
                actorUserId: auditLogs.actorUserId,
                actorRole: auditLogs.actorRole,
                action: auditLogs.action,
                resourceType: auditLogs.resourceType,
                resourceId: auditLogs.resourceId,
                clinicId: auditLogs.clinicId,
                metadata: auditLogs.metadata,
                createdAt: auditLogs.createdAt,
              })
              .from(auditLogs)
              .where(whereClause)
              .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
              .limit(q.limit)
              .offset(q.offset);

            return {
              items: rows.map((r) => ({
                ...r,
                createdAt: r.createdAt.toISOString(),
              })),
              total: Number(totalRow?.cnt ?? 0),
            };
          },
        );
      },
    );

    // -------------------------------------------------------------------------
    // MODULE 1: FULL CLINICS CMS (Create & Edit Clinics)
    // -------------------------------------------------------------------------
    app.post(
      "/clinics",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary: "Create a new partner clinic directly from the Admin Control Center",
          body: z.object({
            name: z.string().trim().min(2).max(120),
            legalName: z.string().trim().min(2).max(160),
            slug: z
              .string()
              .trim()
              .toLowerCase()
              .regex(/^[a-z0-9-]+$/, "Slug must use lowercase letters, numbers, and hyphens")
              .min(2)
              .max(80),
            countryCode: z.string().trim().length(2).toUpperCase().default("TR"),
            city: z.string().trim().min(2).max(80),
            district: z.string().trim().min(2).max(80),
            languagesSpoken: z.array(z.string().trim().min(2).max(10)).min(1),
            aftercarePolicy: z.string().trim().min(5).max(1000),
            verificationStatus: z
              .enum(["PENDING", "VERIFIED", "SUSPENDED"])
              .default("VERIFIED"),
          }),
          response: {
            201: z.object({
              id: z.string().uuid(),
              slug: z.string(),
              name: z.string(),
              verificationStatus: z.enum(["PENDING", "VERIFIED", "SUSPENDED"]),
            }),
          },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        const body = request.body;
        const created = await withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            const [existing] = await tx
              .select({ id: clinics.id })
              .from(clinics)
              .where(eq(clinics.slug, body.slug))
              .limit(1);
            if (existing) {
              throw new ConflictError("A clinic with this slug already exists");
            }
            const [inserted] = await tx
              .insert(clinics)
              .values({
                slug: body.slug,
                name: body.name,
                legalName: body.legalName,
                countryCode: body.countryCode,
                city: body.city,
                district: body.district,
                languagesSpoken: body.languagesSpoken.map((l) => l.toLowerCase()),
                aftercarePolicy: body.aftercarePolicy,
                verificationStatus: body.verificationStatus,
              })
              .returning({
                id: clinics.id,
                slug: clinics.slug,
                name: clinics.name,
                verificationStatus: clinics.verificationStatus,
              });
            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PLATFORM_ADMIN",
              action: "ADMIN_CLINIC_CREATED",
              resourceType: "clinic",
              resourceId: inserted!.id,
              clinicId: inserted!.id,
              metadata: { slug: inserted!.slug, status: inserted!.verificationStatus },
            });
            return inserted!;
          },
        );
        return reply.code(201).send(created);
      },
    );

    app.patch(
      "/clinics/:clinicId",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary: "Update clinic profile details directly from Admin",
          params: z.object({ clinicId: z.string().uuid() }),
          body: z.object({
            name: z.string().trim().min(2).max(120).optional(),
            legalName: z.string().trim().min(2).max(160).optional(),
            city: z.string().trim().min(2).max(80).optional(),
            district: z.string().trim().min(2).max(80).optional(),
            languagesSpoken: z.array(z.string().trim().min(2).max(10)).min(1).optional(),
            aftercarePolicy: z.string().trim().min(5).max(1000).optional(),
          }),
          response: {
            200: z.object({ id: z.string().uuid(), name: z.string() }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const b = request.body;
        return withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            const patch: Record<string, unknown> = { updatedAt: new Date() };
            if (b.name !== undefined) patch.name = b.name;
            if (b.legalName !== undefined) patch.legalName = b.legalName;
            if (b.city !== undefined) patch.city = b.city;
            if (b.district !== undefined) patch.district = b.district;
            if (b.languagesSpoken !== undefined) {
              patch.languagesSpoken = b.languagesSpoken.map((l) => l.toLowerCase());
            }
            if (b.aftercarePolicy !== undefined) patch.aftercarePolicy = b.aftercarePolicy;

            const [updated] = await tx
              .update(clinics)
              .set(patch)
              .where(eq(clinics.id, request.params.clinicId))
              .returning({ id: clinics.id, name: clinics.name });

            if (!updated) throw new NotFoundError("Clinic not found");

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PLATFORM_ADMIN",
              action: "ADMIN_CLINIC_UPDATED",
              resourceType: "clinic",
              resourceId: updated.id,
              clinicId: updated.id,
              metadata: { fields: Object.keys(b) },
            });
            return updated;
          },
        );
      },
    );

    // -------------------------------------------------------------------------
    // MODULE 2: USER ROLE, CLINIC ASSIGNMENT & FORCE SIGN-OUT
    // -------------------------------------------------------------------------
    app.patch(
      "/users/:userId/role",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary: "Update a user's role and optional clinic assignment",
          params: z.object({ userId: z.string().uuid() }),
          body: z.object({
            role: z.enum([
              "PATIENT",
              "CLINIC_ADMIN",
              "CLINIC_STAFF",
              "PATIENT_GUIDE",
              "PLATFORM_ADMIN",
            ]),
            clinicId: z.string().uuid().nullable().optional(),
          }),
          response: {
            200: z.object({
              id: z.string().uuid(),
              role: z.enum([
                "PATIENT",
                "CLINIC_ADMIN",
                "CLINIC_STAFF",
                "PATIENT_GUIDE",
                "PLATFORM_ADMIN",
                "SUPER_ADMIN",
              ]),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        if (
          request.params.userId === actor.userId &&
          request.body.role !== actor.role
        ) {
          throw new BadRequestError("You cannot demote your own admin account");
        }
        return withDbContext(
          { userId: actor.userId, role: actor.role },
          async (tx) => {
            const [target] = await tx
              .select()
              .from(users)
              .where(eq(users.id, request.params.userId))
              .limit(1);
            if (!target) throw new NotFoundError("User not found");
            if (request.body.role !== "PATIENT" && !target.emailNormalized) {
              throw new BadRequestError(
                "Privileged roles require an email address on the account first",
              );
            }

            const [updated] = await tx
              .update(users)
              .set({ role: request.body.role, updatedAt: new Date() })
              .where(eq(users.id, target.id))
              .returning({ id: users.id, role: users.role });

            if (
              (request.body.role === "CLINIC_ADMIN" ||
                request.body.role === "CLINIC_STAFF") &&
              request.body.clinicId
            ) {
              await tx
                .delete(clinicMembers)
                .where(eq(clinicMembers.userId, target.id));
              await tx.insert(clinicMembers).values({
                clinicId: request.body.clinicId,
                userId: target.id,
                memberRole: request.body.role,
              });
            }

            if (request.body.role === "PATIENT_GUIDE") {
              const [existingGuide] = await tx
                .select({ id: patientGuides.id })
                .from(patientGuides)
                .where(eq(patientGuides.userId, target.id))
                .limit(1);
              if (!existingGuide) {
                await tx.insert(patientGuides).values({
                  userId: target.id,
                  displayName: target.emailNormalized?.split("@")[0] ?? "Patient Guide",
                  languages: ["en"],
                  supportedChannels: ["IN_APP", "WHATSAPP", "PORTAL_CHAT"],
                  isAvailable: true,
                });
              }
            }

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PLATFORM_ADMIN",
              action: "ADMIN_USER_ROLE_UPDATED",
              resourceType: "user",
              resourceId: updated!.id,
              clinicId: request.body.clinicId ?? null,
              metadata: {
                previousRole: target.role,
                newRole: updated!.role,
              },
            });

            return updated!;
          },
        );
      },
    );

    app.post(
      "/users/:userId/revoke-sessions",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary: "Force sign-out a user by revoking all active refresh sessions",
          params: z.object({ userId: z.string().uuid() }),
          response: {
            200: z.object({ revokedCount: z.number().int() }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            const revoked = await tx
              .update(userSessions)
              .set({ revokedAt: new Date() })
              .where(
                and(
                  eq(userSessions.userId, request.params.userId),
                  isNull(userSessions.revokedAt),
                ),
              )
              .returning({ id: userSessions.id });

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PLATFORM_ADMIN",
              action: "ADMIN_SESSIONS_REVOKED",
              resourceType: "user",
              resourceId: request.params.userId,
              clinicId: null,
              metadata: { revokedCount: revoked.length },
            });

            return { revokedCount: revoked.length };
          },
        );
      },
    );

    // -------------------------------------------------------------------------
    // MODULE 3: B2B CREDITS LEDGER ADJUSTMENT
    // -------------------------------------------------------------------------
    app.post(
      "/clinics/:clinicId/credits",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary: "Manually grant or deduct clinic B2B credits in the immutable ledger",
          params: z.object({ clinicId: z.string().uuid() }),
          body: z.object({
            delta: z.number().int().refine((n) => n !== 0, "Delta cannot be zero"),
            note: z.string().trim().min(3).max(300),
          }),
          response: {
            201: z.object({
              clinicId: z.string().uuid(),
              delta: z.number().int(),
              balanceAfter: z.number().int(),
            }),
          },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        const { delta, note } = request.body;
        const result = await withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            const [clinic] = await tx
              .select({ id: clinics.id })
              .from(clinics)
              .where(eq(clinics.id, request.params.clinicId))
              .limit(1);
            if (!clinic) throw new NotFoundError("Clinic not found");

            const [latest] = await tx
              .select({ balanceAfter: creditLedger.balanceAfter })
              .from(creditLedger)
              .where(eq(creditLedger.clinicId, clinic.id))
              .orderBy(desc(creditLedger.createdAt), desc(creditLedger.id))
              .limit(1);

            const currentBalance = latest?.balanceAfter ?? 0;
            const nextBalance = currentBalance + delta;
            if (nextBalance < 0) {
              throw new BadRequestError(
                `Insufficient credit balance (${currentBalance}) for deduction of ${delta}`,
              );
            }

            await tx.insert(creditLedger).values({
              clinicId: clinic.id,
              delta,
              balanceAfter: nextBalance,
              reason: "ADMIN_ADJUSTMENT",
              idempotencyKey: `admin_adj_${clinic.id}_${randomUUID()}`,
              referenceId: actor.userId,
            });

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PLATFORM_ADMIN",
              action: "ADMIN_CREDITS_ADJUSTED",
              resourceType: "credit_ledger",
              resourceId: clinic.id,
              clinicId: clinic.id,
              metadata: { delta, balanceAfter: nextBalance, note },
            });

            return { clinicId: clinic.id, delta, balanceAfter: nextBalance };
          },
        );
        return reply.code(201).send(result);
      },
    );

    // -------------------------------------------------------------------------
    // MODULE 4: LIVE MATCHES, CONSULTATIONS & OFFERS PIPELINE
    // -------------------------------------------------------------------------
    app.get(
      "/matches",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary: "Inspect live marketplace matches, suitability scores, and post-consultation offers",
          querystring: z.object({
            limit: z.coerce.number().int().min(1).max(200).default(100),
          }),
          response: {
            200: z.object({
              items: z.array(
                z.object({
                  id: z.string().uuid(),
                  clinicId: z.string().uuid(),
                  clinicName: z.string(),
                  patientCountry: z.string().nullable(),
                  state: z.string(),
                  suitabilityScore: z.number().int(),
                  visibilityBoostApplied: z.boolean(),
                  latestOfferPriceEur: z.number().int().nullable(),
                  latestOfferStayDays: z.number().int().nullable(),
                  createdAt: z.string(),
                  updatedAt: z.string(),
                }),
              ),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            const [matchRows, offerRows] = await Promise.all([
              tx
                .select({
                  id: matches.id,
                  clinicId: matches.clinicId,
                  clinicName: clinics.name,
                  patientCountry: patientProfiles.countryCode,
                  state: matches.state,
                  suitabilityScore: matches.suitabilityScore,
                  visibilityBoostApplied: matches.visibilityBoostApplied,
                  createdAt: matches.createdAt,
                  updatedAt: matches.updatedAt,
                })
                .from(matches)
                .innerJoin(clinics, eq(matches.clinicId, clinics.id))
                .leftJoin(
                  patientProfiles,
                  eq(matches.patientId, patientProfiles.id),
                )
                .orderBy(desc(matches.updatedAt))
                .limit(request.query.limit),
              tx
                .select({
                  matchId: clinicOffers.matchId,
                  confirmedPriceEur: clinicOffers.confirmedPriceEur,
                  stayDays: clinicOffers.stayDays,
                  createdAt: clinicOffers.createdAt,
                })
                .from(clinicOffers)
                .orderBy(desc(clinicOffers.createdAt)),
            ]);

            const offerByMatch = new Map<
              string,
              { price: number; stayDays: number }
            >();
            for (const o of offerRows) {
              if (!offerByMatch.has(o.matchId)) {
                offerByMatch.set(o.matchId, {
                  price: o.confirmedPriceEur,
                  stayDays: o.stayDays,
                });
              }
            }

            return {
              items: matchRows.map((m) => {
                const offer = offerByMatch.get(m.id);
                return {
                  id: m.id,
                  clinicId: m.clinicId,
                  clinicName: m.clinicName,
                  patientCountry: m.patientCountry ?? null,
                  state: m.state,
                  suitabilityScore: m.suitabilityScore,
                  visibilityBoostApplied: m.visibilityBoostApplied,
                  latestOfferPriceEur: offer?.price ?? null,
                  latestOfferStayDays: offer?.stayDays ?? null,
                  createdAt: m.createdAt.toISOString(),
                  updatedAt: m.updatedAt.toISOString(),
                };
              }),
            };
          },
        );
      },
    );

    // -------------------------------------------------------------------------
    // MODULE 5: PATIENT GUIDES & CONSULTANT ROUTING
    // -------------------------------------------------------------------------
    app.get(
      "/guides",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary: "List all Patient Guides and active guide assignments",
          response: {
            200: z.object({
              guides: z.array(
                z.object({
                  id: z.string().uuid(),
                  userId: z.string().uuid(),
                  displayName: z.string(),
                  languages: z.array(z.string()),
                  phoneE164: z.string().nullable(),
                  whatsappE164: z.string().nullable(),
                  isAvailable: z.boolean(),
                  activeAssignmentsCount: z.number().int(),
                }),
              ),
              assignments: z.array(
                z.object({
                  id: z.string().uuid(),
                  guideName: z.string(),
                  preferredChannel: z.string(),
                  status: z.string(),
                  assignedAt: z.string(),
                }),
              ),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            const [guideRows, assignRows] = await Promise.all([
              tx.select().from(patientGuides).orderBy(patientGuides.displayName),
              tx
                .select({
                  id: guideAssignments.id,
                  guideId: guideAssignments.guideId,
                  guideName: patientGuides.displayName,
                  preferredChannel: guideAssignments.preferredChannel,
                  status: guideAssignments.status,
                  assignedAt: guideAssignments.assignedAt,
                })
                .from(guideAssignments)
                .innerJoin(
                  patientGuides,
                  eq(guideAssignments.guideId, patientGuides.id),
                )
                .orderBy(desc(guideAssignments.assignedAt))
                .limit(50),
            ]);

            const activeCounts = new Map<string, number>();
            for (const a of assignRows) {
              if (a.status === "ACTIVE") {
                activeCounts.set(
                  a.guideId,
                  (activeCounts.get(a.guideId) ?? 0) + 1,
                );
              }
            }

            return {
              guides: guideRows.map((g) => ({
                id: g.id,
                userId: g.userId,
                displayName: g.displayName,
                languages: g.languages,
                phoneE164: g.phoneE164,
                whatsappE164: g.whatsappE164,
                isAvailable: g.isAvailable,
                activeAssignmentsCount: activeCounts.get(g.id) ?? 0,
              })),
              assignments: assignRows.map((a) => ({
                id: a.id,
                guideName: a.guideName,
                preferredChannel: a.preferredChannel,
                status: a.status,
                assignedAt: a.assignedAt.toISOString(),
              })),
            };
          },
        );
      },
    );

    app.patch(
      "/guides/:guideId",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary: "Update a Patient Guide / Consultant contact routing details",
          params: z.object({ guideId: z.string().uuid() }),
          body: z.object({
            displayName: z.string().trim().min(2).max(120).optional(),
            phoneE164: z.string().trim().max(30).nullable().optional(),
            whatsappE164: z.string().trim().max(30).nullable().optional(),
            languages: z.array(z.string().trim().min(2).max(10)).min(1).optional(),
            isAvailable: z.boolean().optional(),
          }),
          response: {
            200: z.object({
              id: z.string().uuid(),
              displayName: z.string(),
              isAvailable: z.boolean(),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const b = request.body;
        return withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            const patch: Record<string, unknown> = {};
            if (b.displayName !== undefined) patch.displayName = b.displayName;
            if (b.phoneE164 !== undefined) patch.phoneE164 = b.phoneE164;
            if (b.whatsappE164 !== undefined) patch.whatsappE164 = b.whatsappE164;
            if (b.languages !== undefined) {
              patch.languages = b.languages.map((l) => l.toLowerCase());
            }
            if (b.isAvailable !== undefined) patch.isAvailable = b.isAvailable;

            const [updated] = await tx
              .update(patientGuides)
              .set(patch)
              .where(eq(patientGuides.id, request.params.guideId))
              .returning({
                id: patientGuides.id,
                displayName: patientGuides.displayName,
                isAvailable: patientGuides.isAvailable,
              });
            if (!updated) throw new NotFoundError("Patient guide not found");

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PLATFORM_ADMIN",
              action: "ADMIN_GUIDE_UPDATED",
              resourceType: "patient_guide",
              resourceId: updated.id,
              clinicId: null,
              metadata: { fields: Object.keys(b) },
            });
            return updated;
          },
        );
      },
    );

    // -------------------------------------------------------------------------
    // MODULE 6: CLINIC KNOWLEDGE BASE EDITOR (CONCIERGE BRAIN)
    // -------------------------------------------------------------------------
    app.get(
      "/clinics/:clinicId/knowledge",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary: "List Concierge knowledge entries for a clinic",
          params: z.object({ clinicId: z.string().uuid() }),
          response: {
            200: z.object({
              items: z.array(
                z.object({
                  id: z.string().uuid(),
                  entryType: z.enum([
                    "SPECIALTY",
                    "HIGHLIGHT",
                    "PRACTITIONER",
                    "FAQ",
                  ]),
                  title: z.string(),
                  body: z.string(),
                  tags: z.array(z.string()),
                  anxietyFriendly: z.boolean(),
                  sedationAvailable: z.boolean(),
                  inHouseLab: z.boolean(),
                  vipTransfer: z.boolean(),
                }),
              ),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            const rows = await tx
              .select()
              .from(clinicKnowledgeEntries)
              .where(
                eq(clinicKnowledgeEntries.clinicId, request.params.clinicId),
              )
              .orderBy(desc(clinicKnowledgeEntries.createdAt));
            return {
              items: rows.map((r) => ({
                id: r.id,
                entryType: r.entryType,
                title: r.title,
                body: r.body,
                tags: r.tags,
                anxietyFriendly: r.anxietyFriendly,
                sedationAvailable: r.sedationAvailable,
                inHouseLab: r.inHouseLab,
                vipTransfer: r.vipTransfer,
              })),
            };
          },
        );
      },
    );

    app.post(
      "/clinics/:clinicId/knowledge",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary: "Add a Concierge knowledge entry for a clinic",
          params: z.object({ clinicId: z.string().uuid() }),
          body: z.object({
            entryType: z.enum(["SPECIALTY", "HIGHLIGHT", "PRACTITIONER", "FAQ"]),
            title: z.string().trim().min(2).max(160),
            body: z.string().trim().min(5).max(1500),
            tags: z.array(z.string().trim().min(1).max(40)).default([]),
            anxietyFriendly: z.boolean().default(false),
            sedationAvailable: z.boolean().default(false),
            inHouseLab: z.boolean().default(false),
            vipTransfer: z.boolean().default(false),
          }),
          response: {
            201: z.object({ id: z.string().uuid(), title: z.string() }),
          },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        const b = request.body;
        const searchText = `${b.title} ${b.body} ${b.tags.join(" ")}`.trim();
        const created = await withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            const [inserted] = await tx
              .insert(clinicKnowledgeEntries)
              .values({
                clinicId: request.params.clinicId,
                entryType: b.entryType,
                title: b.title,
                body: b.body,
                tags: b.tags,
                anxietyFriendly: b.anxietyFriendly,
                sedationAvailable: b.sedationAvailable,
                inHouseLab: b.inHouseLab,
                vipTransfer: b.vipTransfer,
                searchText,
              })
              .returning({
                id: clinicKnowledgeEntries.id,
                title: clinicKnowledgeEntries.title,
              });
            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PLATFORM_ADMIN",
              action: "CLINIC_KNOWLEDGE_CREATED",
              resourceType: "clinic_knowledge",
              resourceId: inserted!.id,
              clinicId: request.params.clinicId,
              metadata: { entryType: b.entryType, title: b.title },
            });
            return inserted!;
          },
        );
        return reply.code(201).send(created);
      },
    );

    app.delete(
      "/clinics/:clinicId/knowledge/:entryId",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary: "Delete a Concierge knowledge entry for a clinic",
          params: z.object({
            clinicId: z.string().uuid(),
            entryId: z.string().uuid(),
          }),
          response: { 200: z.object({ deleted: z.boolean() }) },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            const deleted = await tx
              .delete(clinicKnowledgeEntries)
              .where(
                and(
                  eq(clinicKnowledgeEntries.id, request.params.entryId),
                  eq(clinicKnowledgeEntries.clinicId, request.params.clinicId),
                ),
              )
              .returning({ id: clinicKnowledgeEntries.id });
            if (deleted.length === 0) {
              throw new NotFoundError("Knowledge entry not found");
            }
            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PLATFORM_ADMIN",
              action: "CLINIC_KNOWLEDGE_DELETED",
              resourceType: "clinic_knowledge",
              resourceId: request.params.entryId,
              clinicId: request.params.clinicId,
            });
            return { deleted: true };
          },
        );
      },
    );

    // -------------------------------------------------------------------------
    // MODULE 7: SYSTEM HEALTH & CONFIGURATION STATUS
    // -------------------------------------------------------------------------
    app.get(
      "/system-health",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary: "Live infrastructure & integration health status",
          response: {
            200: z.object({
              postgres: z.enum(["up", "down"]),
              postgresLatencyMs: z.number().int(),
              valkey: z.enum(["up", "down"]),
              valkeyLatencyMs: z.number().int(),
              googleOAuthConfigured: z.boolean(),
              smtpConfigured: z.boolean(),
              billingProvider: z.string(),
              nodeEnv: z.string(),
              timestamp: z.string(),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        let pgStatus: "up" | "down" = "down";
        let pgMs = 0;
        const pgStart = Date.now();
        try {
          await withDbContext(
            { userId: actor.userId, role: "PLATFORM_ADMIN" },
            async (tx) => {
              await tx.execute(sql`SELECT 1`);
            },
          );
          pgStatus = "up";
          pgMs = Date.now() - pgStart;
        } catch {
          pgMs = Date.now() - pgStart;
        }

        let redisStatus: "up" | "down" = "down";
        let redisMs = 0;
        const redisStart = Date.now();
        try {
          const pong = await getValkey().ping();
          if (pong === "PONG") redisStatus = "up";
          redisMs = Date.now() - redisStart;
        } catch {
          redisMs = Date.now() - redisStart;
        }

        return {
          postgres: pgStatus,
          postgresLatencyMs: pgMs,
          valkey: redisStatus,
          valkeyLatencyMs: redisMs,
          googleOAuthConfigured: Boolean(
            env?.GOOGLE_CLIENT_ID && env?.GOOGLE_CLIENT_SECRET,
          ),
          smtpConfigured: Boolean(env?.SMTP_HOST),
          billingProvider: env?.BILLING_PROVIDER ?? "unknown",
          nodeEnv: env?.NODE_ENV ?? process.env.NODE_ENV ?? "unknown",
          timestamp: new Date().toISOString(),
        };
      },
    );

    // -------------------------------------------------------------------------
    // GET /api/v1/admin/my-requests — Strictly scoped to the caller's own requests
    // -------------------------------------------------------------------------
    app.get(
      "/my-requests",
      {
        preHandler: adminRead,
        schema: {
          tags: ["Admin"],
          summary: "List the logged-in admin's own queued approval requests and statuses",
          response: {
            200: z.object({
              items: z.array(
                z.object({
                  id: z.string().uuid(),
                  actionType: z.string(),
                  actionSummary: z.string(),
                  targetResource: z.string(),
                  targetId: z.string().nullable(),
                  method: z.string(),
                  routePath: z.string(),
                  payloadJson: z.record(z.unknown()),
                  status: z.enum(["PENDING", "APPROVED", "REJECTED", "EXPIRED"]),
                  rejectionReason: z.string().nullable(),
                  createdAt: z.string(),
                  reviewedAt: z.string().nullable(),
                }),
              ),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: actor.role },
          async (tx) => {
            const rows = await tx
              .select()
              .from(pendingAdminActions)
              .where(eq(pendingAdminActions.requestedByAdminId, actor.userId))
              .orderBy(desc(pendingAdminActions.createdAt))
              .limit(100);

            const now = Date.now();
            return {
              items: rows.map((r) => ({
                id: r.id,
                actionType: r.actionType,
                actionSummary: formatAdminActionSummary(r.actionType),
                targetResource: r.targetResource,
                targetId: r.targetId,
                method: r.method,
                routePath: r.routePath,
                payloadJson: r.payloadJson,
                status:
                  r.status === "PENDING" && r.expiresAt.getTime() <= now
                    ? ("EXPIRED" as const)
                    : r.status,
                rejectionReason: r.rejectionReason,
                createdAt: r.createdAt.toISOString(),
                reviewedAt: r.reviewedAt?.toISOString() ?? null,
              })),
            };
          },
        );
      },
    );

    // -------------------------------------------------------------------------
    // GET /api/v1/admin/notifications — Strictly scoped to recipient_user_id = caller
    // -------------------------------------------------------------------------
    app.get(
      "/notifications",
      {
        preHandler: adminRead,
        schema: {
          tags: ["Admin"],
          summary: "List latest 30 admin notifications and unread count for the current admin",
          response: {
            200: z.object({
              unreadCount: z.number().int(),
              pendingApprovalsCount: z.number().int().nullable(),
              items: z.array(
                z.object({
                  id: z.string().uuid(),
                  type: z.enum([
                    "APPROVAL_REQUESTED",
                    "REQUEST_APPROVED",
                    "REQUEST_REJECTED",
                  ]),
                  title: z.string(),
                  message: z.string(),
                  relatedApprovalId: z.string().uuid().nullable(),
                  readAt: z.string().nullable(),
                  createdAt: z.string(),
                }),
              ),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: actor.role },
          async (tx) => {
            const [rows, unreadRow] = await Promise.all([
              tx
                .select()
                .from(adminNotifications)
                .where(eq(adminNotifications.recipientUserId, actor.userId))
                .orderBy(desc(adminNotifications.createdAt))
                .limit(30),
              tx
                .select({ cnt: count() })
                .from(adminNotifications)
                .where(
                  and(
                    eq(adminNotifications.recipientUserId, actor.userId),
                    isNull(adminNotifications.readAt),
                  ),
                ),
            ]);

            let pendingApprovalsCount: number | null = null;
            if (actor.role === "SUPER_ADMIN") {
              const [pendingRow] = await tx
                .select({ cnt: count() })
                .from(pendingAdminActions)
                .where(
                  and(
                    eq(pendingAdminActions.status, "PENDING"),
                    gte(pendingAdminActions.expiresAt, new Date()),
                  ),
                );
              pendingApprovalsCount = Number(pendingRow?.cnt ?? 0);
            }

            return {
              unreadCount: Number(unreadRow[0]?.cnt ?? 0),
              pendingApprovalsCount,
              items: rows.map((n) => ({
                id: n.id,
                type: n.type,
                title: n.title,
                message: n.message,
                relatedApprovalId: n.relatedApprovalId,
                readAt: n.readAt?.toISOString() ?? null,
                createdAt: n.createdAt.toISOString(),
              })),
            };
          },
        );
      },
    );

    // POST /api/v1/admin/notifications/:id/read — User-local state (not queued by Maker-Checker)
    app.post(
      "/notifications/:id/read",
      {
        preHandler: adminRead,
        schema: {
          tags: ["Admin"],
          summary: "Mark a single admin notification as read (strictly own recipient)",
          params: z.object({ id: z.string().uuid() }),
          response: {
            200: z.object({ ok: z.literal(true) }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        await withDbContext(
          { userId: actor.userId, role: actor.role },
          async (tx) => {
            await tx
              .update(adminNotifications)
              .set({ readAt: new Date() })
              .where(
                and(
                  eq(adminNotifications.id, request.params.id),
                  eq(adminNotifications.recipientUserId, actor.userId),
                  isNull(adminNotifications.readAt),
                ),
              );
          },
        );
        return { ok: true as const };
      },
    );

    // POST /api/v1/admin/notifications/read-all — User-local state (not queued by Maker-Checker)
    app.post(
      "/notifications/read-all",
      {
        preHandler: adminRead,
        schema: {
          tags: ["Admin"],
          summary: "Mark all unread admin notifications as read (strictly own recipient)",
          response: {
            200: z.object({ ok: z.literal(true) }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        await withDbContext(
          { userId: actor.userId, role: actor.role },
          async (tx) => {
            await tx
              .update(adminNotifications)
              .set({ readAt: new Date() })
              .where(
                and(
                  eq(adminNotifications.recipientUserId, actor.userId),
                  isNull(adminNotifications.readAt),
                ),
              );
          },
        );
        return { ok: true as const };
      },
    );
  };
}
