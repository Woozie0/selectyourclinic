import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { FastifyReply, FastifyRequest } from "fastify";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  isMatchStatePricingUnlocked,
  PRICING_UNLOCKED_MATCH_STATES,
  type MatchState,
} from "@syc/shared-types";
import type { AppEnv } from "../../config/env.js";
import {
  withDbContext,
  withPublicCatalogDbContext,
  type AppDatabase,
} from "../../db/client.js";
import {
  conciergeThreads,
  conciergeTurns,
  matches,
  patientProfiles,
  qualificationSubmissions,
} from "../../db/schema.js";
import { getValkey } from "../../infra/valkey.js";
import type { EdDsaJwtService } from "../../security/auth/jwt.js";
import {
  PatientDataShreddedError,
  type PatientEnvelopeCrypto,
} from "../../security/crypto/index.js";
import { BadRequestError, NotFoundError } from "../../security/errors.js";
import type { createAuthGuards } from "../../security/http-guards.js";
import { enforceRateLimit } from "../../security/rate-limit.js";
import type { ConciergeLlmProvider } from "./concierge.llm-provider.js";
import {
  ConciergeCriteriaUpdateSchema,
  ConciergeMessageRequestSchema,
  ConciergeResponseSchema,
  ExtractedCriteriaSchema,
  type ConciergeClinicCard,
  type ExtractedCriteria,
} from "./concierge.schemas.js";
import {
  buildCriteriaPills,
  searchGroundedClinics,
} from "./concierge.search.js";

const GUEST_COOKIE_NAME = "syc_concierge_guest";
const GUEST_TTL_SECONDS = 7 * 24 * 3600;

interface GuestThreadState {
  criteria: ExtractedCriteria;
  locale: "en" | "fr";
  turns: Array<{
    id: string;
    role: "PATIENT" | "CONCIERGE";
    content: string;
    handoffToGuide: boolean;
    recommendedClinicIds: string[];
    createdAt: string;
  }>;
  lastRecommendedClinicIds: string[];
  lastReply: string;
  lastFollowUps: string[];
  lastHandoff: boolean;
}

function signGuestId(guestId: string, pepperHex: string): string {
  const sig = createHmac("sha256", Buffer.from(pepperHex, "hex"))
    .update(`concierge:${guestId}`)
    .digest("base64url");
  return `${guestId}.${sig}`;
}

function verifyGuestCookie(
  rawCookie: string | undefined,
  pepperHex: string,
): string | null {
  if (!rawCookie) return null;
  const parts = rawCookie.split(".");
  if (parts.length !== 2) return null;
  const [guestId, sig] = parts as [string, string];
  if (!z.string().uuid().safeParse(guestId).success) return null;
  const expected = signGuestId(guestId, pepperHex).split(".")[1]!;
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return guestId;
}

function setGuestCookie(
  reply: FastifyReply,
  guestId: string,
  env: AppEnv,
): void {
  const signed = signGuestId(guestId, env.SYC_BLIND_INDEX_PEPPER_HEX);
  reply.setCookie(GUEST_COOKIE_NAME, signed, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.COOKIE_SECURE,
    path: "/",
    maxAge: GUEST_TTL_SECONDS,
  });
}

async function resolveOptionalPatientUserId(
  request: FastifyRequest,
  jwtService: EdDsaJwtService,
): Promise<string | null> {
  const auth = request.headers.authorization;
  if (!auth || !auth.startsWith("Bearer ")) return null;
  const token = auth.slice("Bearer ".length).trim();
  if (!token) return null;
  try {
    const claims = await jwtService.verifyAccessToken(token);
    if (claims.role !== "PATIENT") return null;
    const isRevoked = await getValkey().get(`session:revoked:${claims.sid}`);
    if (isRevoked !== null) return null;
    return claims.sub;
  } catch {
    return null;
  }
}

async function loadPatientUnlockedClinicIds(
  db: AppDatabase,
  patientId: string,
): Promise<Set<string>> {
  const rows = await db
    .select({ clinicId: matches.clinicId })
    .from(matches)
    .where(
      and(
        eq(matches.patientId, patientId),
        inArray(matches.state, [...PRICING_UNLOCKED_MATCH_STATES]),
      ),
    );
  return new Set(rows.map((r) => r.clinicId));
}

function mapCriteriaToQualification(criteria: ExtractedCriteria) {
  return {
    step1TreatmentIntent: criteria.treatmentIntent ?? "NOT_SURE_YET",
    step2Priorities: criteria.priorities,
    step3BudgetEurMax: criteria.budgetMaxEur,
    step3PreferredTimeline:
      criteria.maxStayDays && criteria.maxStayDays <= 5
        ? "NEXT_MONTH"
        : "WITHIN_3_MONTHS",
    step4Availability: {
      maxStayDays: criteria.maxStayDays,
      anxietySensitive: criteria.anxietySensitive,
      preferredLanguage: criteria.preferredLanguage,
    },
    rawAnswers: {
      source: "CONCIERGE",
      treatmentQuery: criteria.treatmentQuery,
    },
  };
}

/**
 * Persists a qualification submission and syncs match rows (`DISCOVERED` unless already promoted)
 * so the patient discovers/compares/chats seamlessly across Concierge, /discover, and /matches.
 */
async function syncQualificationAndMatches(
  db: AppDatabase,
  params: {
    patientId: string;
    criteria: ExtractedCriteria;
    clinics: ConciergeClinicCard[];
    promoteClinicId?: string;
    promoteAction?: "SAVED" | "MATCHED";
  },
): Promise<{
  qualificationId: string;
  clinicsWithMatches: ConciergeClinicCard[];
}> {
  const qualInput = mapCriteriaToQualification(params.criteria);

  const [qualRow] = await db
    .insert(qualificationSubmissions)
    .values({
      patientId: params.patientId,
      schemaVersion: 1,
      ...qualInput,
    })
    .returning({ id: qualificationSubmissions.id });

  const qualId = qualRow!.id;
  const existingMatches = await db
    .select()
    .from(matches)
    .where(eq(matches.patientId, params.patientId));

  const enriched: ConciergeClinicCard[] = [];

  for (const card of params.clinics) {
    // Re-use any latest existing match row for this patient+clinic if present cleanly
    const existingForClinic = existingMatches.find(
      (m) => m.clinicId === card.clinicId,
    );
    const shouldPromote =
      params.promoteClinicId === card.clinicId && params.promoteAction;

    if (existingForClinic) {
      const nextState = shouldPromote
        ? ["DISCOVERED", "SAVED", "PASSED"].includes(existingForClinic.state)
          ? params.promoteAction!
          : existingForClinic.state
        : existingForClinic.state;

      const [updated] = await db
        .update(matches)
        .set({
          suitabilityScore: card.suitabilityScore,
          fitReasons: card.fitReasons,
          state: nextState,
          updatedAt: new Date(),
        })
        .where(eq(matches.id, existingForClinic.id))
        .returning({ id: matches.id, state: matches.state });

      enriched.push({
        ...card,
        matchId: updated!.id,
        matchState: updated!.state,
        pricingLocked: !isMatchStatePricingUnlocked(
          updated!.state as MatchState,
        ),
      });
    } else {
      const targetState = shouldPromote
        ? params.promoteAction!
        : ("DISCOVERED" as const);
      const [inserted] = await db
        .insert(matches)
        .values({
          patientId: params.patientId,
          clinicId: card.clinicId,
          qualificationId: qualId,
          suitabilityScore: card.suitabilityScore,
          visibilityBoostApplied: card.visibilityBoostApplied,
          fitReasons: card.fitReasons,
          state: targetState,
        })
        .returning({ id: matches.id, state: matches.state });

      enriched.push({
        ...card,
        matchId: inserted!.id,
        matchState: inserted!.state,
        pricingLocked: !isMatchStatePricingUnlocked(
          inserted!.state as MatchState,
        ),
      });
    }
  }

  return { qualificationId: qualId, clinicsWithMatches: enriched };
}

export function createConciergeRoutes(deps: {
  env: AppEnv;
  jwtService: EdDsaJwtService;
  envelopeCrypto: PatientEnvelopeCrypto;
  guards: ReturnType<typeof createAuthGuards>;
  llmProvider: ConciergeLlmProvider;
}): FastifyPluginAsyncZod {
  return async (app) => {
    const valkey = getValkey();
    const patientOnly = [
      deps.guards.requireAuth,
      deps.guards.requireRoles(["PATIENT"]),
    ];

    async function loadGuestState(
      request: FastifyRequest,
      reply: FastifyReply,
    ): Promise<{ guestId: string; state: GuestThreadState }> {
      let guestId = verifyGuestCookie(
        request.cookies[GUEST_COOKIE_NAME],
        deps.env.SYC_BLIND_INDEX_PEPPER_HEX,
      );
      let state: GuestThreadState | null = null;
      if (guestId) {
        const raw = await valkey.get(`concierge:guest:${guestId}`);
        if (raw) {
          try {
            state = JSON.parse(raw) as GuestThreadState;
          } catch {
            state = null;
          }
        }
      }
      if (!guestId) {
        guestId = randomUUID();
      }
      if (!state) {
        state = {
          criteria: ExtractedCriteriaSchema.parse({}),
          locale: "en",
          turns: [],
          lastRecommendedClinicIds: [],
          lastReply: "",
          lastFollowUps: [],
          lastHandoff: false,
        };
      }
      setGuestCookie(reply, guestId, deps.env);
      return { guestId, state };
    }

    async function saveGuestState(
      guestId: string,
      state: GuestThreadState,
    ): Promise<void> {
      await valkey.set(
        `concierge:guest:${guestId}`,
        JSON.stringify(state),
        "EX",
        GUEST_TTL_SECONDS,
      );
    }

    // -------------------------------------------------------------------------
    // POST /api/v1/concierge/message (supports both guest & authenticated PATIENT)
    // -------------------------------------------------------------------------
    app.post(
      "/message",
      {
        schema: {
          tags: ["Concierge"],
          summary:
            "Send a natural-language request to the grounded SelectYourClinic concierge",
          body: ConciergeMessageRequestSchema,
          response: {
            200: ConciergeResponseSchema,
          },
        },
      },
      async (request, reply) => {
        const patientUserId = await resolveOptionalPatientUserId(
          request,
          deps.jwtService,
        );

        await enforceRateLimit(
          valkey,
          reply,
          `concierge:${patientUserId ?? request.ip}`,
          30,
          60,
        );

        const wantsSse = request.headers.accept?.includes("text/event-stream");

        let responsePayload: z.infer<typeof ConciergeResponseSchema>;

        if (patientUserId) {
          responsePayload = await withDbContext(
            { userId: patientUserId, role: "PATIENT" },
            async (tx) => {
              const [profile] = await tx
                .select({
                  id: patientProfiles.id,
                  preferredLocale: patientProfiles.preferredLocale,
                })
                .from(patientProfiles)
                .where(eq(patientProfiles.userId, patientUserId))
                .limit(1);

              if (!profile) {
                throw new NotFoundError("Patient profile not found");
              }

              let [thread] = await tx
                .select()
                .from(conciergeThreads)
                .where(eq(conciergeThreads.patientId, profile.id))
                .limit(1);

              if (!thread) {
                const [created] = await tx
                  .insert(conciergeThreads)
                  .values({
                    patientId: profile.id,
                    extractedPreferences: ExtractedCriteriaSchema.parse({}),
                  })
                  .returning();
                thread = created!;
              } else if (request.body.resetThread) {
                await tx
                  .delete(conciergeTurns)
                  .where(eq(conciergeTurns.threadId, thread.id));
                const [reset] = await tx
                  .update(conciergeThreads)
                  .set({
                    extractedPreferences: ExtractedCriteriaSchema.parse({}),
                    lastRecommendedClinicIds: [],
                    updatedAt: new Date(),
                  })
                  .where(eq(conciergeThreads.id, thread.id))
                  .returning();
                thread = reset!;
              }

              const previousCriteria = ExtractedCriteriaSchema.parse(
                thread.extractedPreferences ?? {},
              );

              const {
                criteria,
                locale,
                diagnosticRequestDetected,
              } = await deps.llmProvider.extractIntentAndCriteria({
                message: request.body.message,
                locale: request.body.locale,
                previousCriteria,
              });

              const unlockedClinicIds = await loadPatientUnlockedClinicIds(
                tx,
                profile.id,
              );

              const { clinics: foundClinics, unknownClinicQuery } =
                await searchGroundedClinics(tx, {
                  criteria,
                  rawMessage: request.body.message,
                  locale,
                  unlockedClinicIds,
                });

              const handoffToGuide =
                criteria.isUnsure ||
                criteria.anxietySensitive ||
                criteria.followUpAction === "HANDOFF_GUIDE" ||
                diagnosticRequestDetected;

              const { reply: replyText, suggestedFollowUps } =
                await deps.llmProvider.composeGroundedReply({
                  message: request.body.message,
                  locale,
                  criteria,
                  clinics: foundClinics,
                  handoffToGuide,
                  unknownClinicQuery,
                  diagnosticRequestDetected,
                });

              const { qualificationId, clinicsWithMatches } =
                await syncQualificationAndMatches(tx, {
                  patientId: profile.id,
                  criteria,
                  clinics: foundClinics,
                });

              const clinicIds = clinicsWithMatches.map((c) => c.clinicId);

              // Encrypt BOTH patient and concierge turns under patient DEK
              const userEnc = await deps.envelopeCrypto.encryptConciergeTurn(
                tx,
                profile.id,
                thread.id,
                request.body.message,
              );
              const replyEnc = await deps.envelopeCrypto.encryptConciergeTurn(
                tx,
                profile.id,
                thread.id,
                replyText,
              );

              await tx.insert(conciergeTurns).values([
                {
                  threadId: thread.id,
                  patientId: profile.id,
                  role: "PATIENT",
                  contentCiphertext: userEnc.ciphertext,
                  iv: userEnc.iv,
                  authTag: userEnc.authTag,
                  keyVersion: userEnc.keyVersion,
                  extractedPreferencesSnapshot: criteria,
                  recommendedClinicIds: [],
                  handoffToGuide: false,
                },
                {
                  threadId: thread.id,
                  patientId: profile.id,
                  role: "CONCIERGE",
                  contentCiphertext: replyEnc.ciphertext,
                  iv: replyEnc.iv,
                  authTag: replyEnc.authTag,
                  keyVersion: replyEnc.keyVersion,
                  extractedPreferencesSnapshot: criteria,
                  recommendedClinicIds: clinicIds,
                  handoffToGuide,
                },
              ]);

              await tx
                .update(conciergeThreads)
                .set({
                  qualificationId,
                  extractedPreferences: criteria,
                  lastRecommendedClinicIds: clinicIds,
                  updatedAt: new Date(),
                })
                .where(eq(conciergeThreads.id, thread.id));

              return {
                threadId: thread.id,
                reply: replyText,
                extractedCriteria: criteria,
                criteriaPills: buildCriteriaPills(criteria, locale),
                recommendedClinics: clinicsWithMatches,
                suggestedFollowUps,
                handoffToGuide,
              };
            },
          );
        } else {
          // Guest anonymous flow stored in signed HttpOnly session + Valkey (0 PII)
          const { guestId, state } = await loadGuestState(request, reply);
          if (request.body.resetThread) {
            state.criteria = ExtractedCriteriaSchema.parse({});
            state.turns = [];
            state.lastRecommendedClinicIds = [];
          }

          const {
            criteria,
            locale,
            diagnosticRequestDetected,
          } = await deps.llmProvider.extractIntentAndCriteria({
            message: request.body.message,
            locale: request.body.locale ?? state.locale,
            previousCriteria: state.criteria,
          });

          const { clinics: foundClinics, unknownClinicQuery } =
            await withPublicCatalogDbContext((tx) =>
              searchGroundedClinics(tx, {
                criteria,
                rawMessage: request.body.message,
                locale,
              }),
            );

          const handoffToGuide =
            criteria.isUnsure ||
            criteria.anxietySensitive ||
            criteria.followUpAction === "HANDOFF_GUIDE" ||
            diagnosticRequestDetected;

          const { reply: replyText, suggestedFollowUps } =
            await deps.llmProvider.composeGroundedReply({
              message: request.body.message,
              locale,
              criteria,
              clinics: foundClinics,
              handoffToGuide,
              unknownClinicQuery,
              diagnosticRequestDetected,
            });

          const nowIso = new Date().toISOString();
          const recIds = foundClinics.map((c) => c.clinicId);
          state.criteria = criteria;
          state.locale = locale;
          state.lastRecommendedClinicIds = recIds;
          state.lastReply = replyText;
          state.lastFollowUps = suggestedFollowUps;
          state.lastHandoff = handoffToGuide;
          state.turns.push(
            {
              id: randomUUID(),
              role: "PATIENT",
              content: request.body.message,
              handoffToGuide: false,
              recommendedClinicIds: [],
              createdAt: nowIso,
            },
            {
              id: randomUUID(),
              role: "CONCIERGE",
              content: replyText,
              handoffToGuide,
              recommendedClinicIds: recIds,
              createdAt: nowIso,
            },
          );
          if (state.turns.length > 40) {
            state.turns = state.turns.slice(-40);
          }

          await saveGuestState(guestId, state);

          responsePayload = {
            threadId: null,
            reply: replyText,
            extractedCriteria: criteria,
            criteriaPills: buildCriteriaPills(criteria, locale),
            recommendedClinics: foundClinics,
            suggestedFollowUps,
            handoffToGuide,
          };
        }

        if (wantsSse) {
          reply.raw.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
            "X-Accel-Buffering": "no",
          });
          reply.raw.write(
            `event: complete\ndata: ${JSON.stringify(responsePayload)}\n\n`,
          );
          reply.raw.end();
          return reply;
        }

        return reply.code(200).send(responsePayload);
      },
    );

    // -------------------------------------------------------------------------
    // POST /api/v1/concierge/criteria (adjust or remove a live criterion pill)
    // -------------------------------------------------------------------------
    app.post(
      "/criteria",
      {
        schema: {
          tags: ["Concierge"],
          summary: "Update or clear extracted criteria pills and recompute recommendations",
          body: ConciergeCriteriaUpdateSchema,
          response: { 200: ConciergeResponseSchema },
        },
      },
      async (request, reply) => {
        const patientUserId = await resolveOptionalPatientUserId(
          request,
          deps.jwtService,
        );
        await enforceRateLimit(
          valkey,
          reply,
          `concierge:${patientUserId ?? request.ip}`,
          30,
          60,
        );

        const applyRemove = (base: ExtractedCriteria): ExtractedCriteria => {
          const merged = {
            ...base,
            ...request.body.criteria,
            priorities:
              request.body.criteria.priorities ?? base.priorities ?? [],
          };
          switch (request.body.removeKey) {
            case "treatmentIntent":
              merged.treatmentIntent = null;
              merged.treatmentQuery = null;
              merged.isUnsure = false;
              break;
            case "treatmentQuery":
              merged.treatmentQuery = null;
              break;
            case "budgetMaxEur":
              merged.budgetMaxEur = null;
              break;
            case "maxStayDays":
              merged.maxStayDays = null;
              merged.priorities = merged.priorities.filter(
                (p) => p !== "SHORT_STAY",
              );
              break;
            case "preferredLanguage":
              merged.preferredLanguage = null;
              merged.priorities = merged.priorities.filter(
                (p) => p !== "LANGUAGE_MATCH",
              );
              break;
            case "anxietySensitive":
              merged.anxietySensitive = false;
              merged.priorities = merged.priorities.filter(
                (p) => p !== "ANXIETY_CARE",
              );
              break;
            case "remoteAftercare":
              merged.priorities = merged.priorities.filter(
                (p) => p !== "REMOTE_AFTERCARE",
              );
              break;
          }
          return ExtractedCriteriaSchema.parse(merged);
        };

        if (patientUserId) {
          return withDbContext(
            { userId: patientUserId, role: "PATIENT" },
            async (tx) => {
              const [profile] = await tx
                .select({ id: patientProfiles.id })
                .from(patientProfiles)
                .where(eq(patientProfiles.userId, patientUserId))
                .limit(1);
              if (!profile) throw new NotFoundError("Patient profile not found");

              let [thread] = await tx
                .select()
                .from(conciergeThreads)
                .where(eq(conciergeThreads.patientId, profile.id))
                .limit(1);

              const current = thread
                ? ExtractedCriteriaSchema.parse(thread.extractedPreferences ?? {})
                : ExtractedCriteriaSchema.parse({});
              const nextCriteria = applyRemove(current);
              const locale = request.body.locale ?? "en";

              const unlockedClinicIds = await loadPatientUnlockedClinicIds(
                tx,
                profile.id,
              );

              const { clinics: foundClinics } = await searchGroundedClinics(tx, {
                criteria: nextCriteria,
                rawMessage: nextCriteria.treatmentQuery ?? "",
                locale,
                unlockedClinicIds,
              });

              const handoffToGuide =
                nextCriteria.isUnsure ||
                nextCriteria.anxietySensitive ||
                nextCriteria.followUpAction === "HANDOFF_GUIDE";

              const { reply: replyText, suggestedFollowUps } =
                await deps.llmProvider.composeGroundedReply({
                  message: nextCriteria.treatmentQuery ?? "",
                  locale,
                  criteria: nextCriteria,
                  clinics: foundClinics,
                  handoffToGuide,
                });

              const { qualificationId, clinicsWithMatches } =
                await syncQualificationAndMatches(tx, {
                  patientId: profile.id,
                  criteria: nextCriteria,
                  clinics: foundClinics,
                });

              if (thread) {
                await tx
                  .update(conciergeThreads)
                  .set({
                    qualificationId,
                    extractedPreferences: nextCriteria,
                    lastRecommendedClinicIds: clinicsWithMatches.map(
                      (c) => c.clinicId,
                    ),
                    updatedAt: new Date(),
                  })
                  .where(eq(conciergeThreads.id, thread.id));
              }

              return {
                threadId: thread?.id ?? null,
                reply: replyText,
                extractedCriteria: nextCriteria,
                criteriaPills: buildCriteriaPills(nextCriteria, locale),
                recommendedClinics: clinicsWithMatches,
                suggestedFollowUps,
                handoffToGuide,
              };
            },
          );
        }

        const { guestId, state } = await loadGuestState(request, reply);
        const nextCriteria = applyRemove(state.criteria);
        const locale = request.body.locale ?? state.locale;

        const { clinics: foundClinics } = await withPublicCatalogDbContext((tx) =>
          searchGroundedClinics(tx, {
            criteria: nextCriteria,
            rawMessage: nextCriteria.treatmentQuery ?? "",
            locale,
          }),
        );

        const handoffToGuide =
          nextCriteria.isUnsure ||
          nextCriteria.anxietySensitive ||
          nextCriteria.followUpAction === "HANDOFF_GUIDE";

        const { reply: replyText, suggestedFollowUps } =
          await deps.llmProvider.composeGroundedReply({
            message: nextCriteria.treatmentQuery ?? "",
            locale,
            criteria: nextCriteria,
            clinics: foundClinics,
            handoffToGuide,
          });

        state.criteria = nextCriteria;
        state.locale = locale;
        state.lastRecommendedClinicIds = foundClinics.map((c) => c.clinicId);
        state.lastReply = replyText;
        state.lastFollowUps = suggestedFollowUps;
        state.lastHandoff = handoffToGuide;
        await saveGuestState(guestId, state);

        return {
          threadId: null,
          reply: replyText,
          extractedCriteria: nextCriteria,
          criteriaPills: buildCriteriaPills(nextCriteria, locale),
          recommendedClinics: foundClinics,
          suggestedFollowUps,
          handoffToGuide,
        };
      },
    );

    // -------------------------------------------------------------------------
    // GET /api/v1/concierge/threads/current (PATIENT: reload & decrypt history)
    // -------------------------------------------------------------------------
    app.get(
      "/threads/current",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Concierge"],
          summary: "Load decrypted patient concierge thread and recommended clinics",
          response: { 200: ConciergeResponseSchema },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const [profile] = await tx
              .select({
                id: patientProfiles.id,
                preferredLocale: patientProfiles.preferredLocale,
              })
              .from(patientProfiles)
              .where(eq(patientProfiles.userId, actor.userId))
              .limit(1);
            if (!profile) throw new NotFoundError("Patient profile not found");

            const [thread] = await tx
              .select()
              .from(conciergeThreads)
              .where(eq(conciergeThreads.patientId, profile.id))
              .limit(1);

            if (!thread) {
              const emptyCriteria = ExtractedCriteriaSchema.parse({});
              return {
                threadId: null,
                reply: "",
                extractedCriteria: emptyCriteria,
                criteriaPills: [],
                recommendedClinics: [],
                suggestedFollowUps: [],
                handoffToGuide: false,
                turns: [],
              };
            }

            const turnRows = await tx
              .select()
              .from(conciergeTurns)
              .where(eq(conciergeTurns.threadId, thread.id))
              .orderBy(asc(conciergeTurns.createdAt));

            const turns = [];
            for (const t of turnRows) {
              try {
                const content = await deps.envelopeCrypto.decryptConciergeTurn(
                  tx,
                  profile.id,
                  thread.id,
                  {
                    ciphertext: t.contentCiphertext,
                    iv: t.iv,
                    authTag: t.authTag,
                  },
                );
                turns.push({
                  id: t.id,
                  role: t.role as "PATIENT" | "CONCIERGE",
                  content,
                  handoffToGuide: t.handoffToGuide,
                  createdAt: t.createdAt.toISOString(),
                });
              } catch (err) {
                if (err instanceof PatientDataShreddedError) {
                  throw new NotFoundError("Concierge history erased via GDPR");
                }
                throw err;
              }
            }

            const criteria = ExtractedCriteriaSchema.parse(
              thread.extractedPreferences ?? {},
            );
            const locale = profile.preferredLocale === "fr" ? "fr" : "en";
            const existingMatches = await tx
              .select()
              .from(matches)
              .where(eq(matches.patientId, profile.id));
            const unlockedClinicIds = new Set(
              existingMatches
                .filter((m) =>
                  isMatchStatePricingUnlocked(m.state as MatchState),
                )
                .map((m) => m.clinicId),
            );

            const { clinics: foundClinics } = await searchGroundedClinics(tx, {
              criteria,
              rawMessage: criteria.treatmentQuery ?? "",
              locale,
              unlockedClinicIds,
            });

            const hydratedClinics = foundClinics.map((c) => {
              const existing = existingMatches.find(
                (m) => m.clinicId === c.clinicId,
              );
              return existing
                ? {
                    ...c,
                    matchId: existing.id,
                    matchState: existing.state,
                    pricingLocked: !isMatchStatePricingUnlocked(
                      existing.state as MatchState,
                    ),
                  }
                : c;
            });

            const lastReplyTurn = [...turns]
              .reverse()
              .find((t) => t.role === "CONCIERGE");

            return {
              threadId: thread.id,
              reply: lastReplyTurn?.content ?? "",
              extractedCriteria: criteria,
              criteriaPills: buildCriteriaPills(criteria, locale),
              recommendedClinics: hydratedClinics,
              suggestedFollowUps: [
                "Compare these clinics",
                "Talk to a Patient Guide",
              ],
              handoffToGuide: Boolean(lastReplyTurn?.handoffToGuide),
              turns,
            };
          },
        );
      },
    );

    // -------------------------------------------------------------------------
    // POST /api/v1/concierge/attach-guest (PATIENT: promote guest session seamlessly)
    // -------------------------------------------------------------------------
    app.post(
      "/attach-guest",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Concierge"],
          summary:
            "Transfer guest concierge conversation & criteria into authenticated encrypted storage",
          body: z
            .object({
              targetClinicId: z.string().uuid().optional(),
              initialAction: z.enum(["SAVED", "MATCHED"]).optional(),
            })
            .default({}),
          response: {
            200: ConciergeResponseSchema,
          },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        const guestId = verifyGuestCookie(
          request.cookies[GUEST_COOKIE_NAME],
          deps.env.SYC_BLIND_INDEX_PEPPER_HEX,
        );

        let guestState: GuestThreadState | null = null;
        if (guestId) {
          const raw = await valkey.get(`concierge:guest:${guestId}`);
          if (raw) {
            try {
              guestState = JSON.parse(raw) as GuestThreadState;
            } catch {
              guestState = null;
            }
          }
        }

        const result = await withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const [profile] = await tx
              .select({ id: patientProfiles.id })
              .from(patientProfiles)
              .where(eq(patientProfiles.userId, actor.userId))
              .limit(1);
            if (!profile) throw new NotFoundError("Patient profile not found");

            let [thread] = await tx
              .select()
              .from(conciergeThreads)
              .where(eq(conciergeThreads.patientId, profile.id))
              .limit(1);

            const criteria = guestState
              ? ExtractedCriteriaSchema.parse(guestState.criteria)
              : ExtractedCriteriaSchema.parse(thread?.extractedPreferences ?? {});
            const locale = guestState?.locale ?? "en";

            if (!thread) {
              const [created] = await tx
                .insert(conciergeThreads)
                .values({
                  patientId: profile.id,
                  extractedPreferences: criteria,
                })
                .returning();
              thread = created!;
            }

            if (guestState && guestState.turns.length > 0) {
              for (const turn of guestState.turns) {
                const enc = await deps.envelopeCrypto.encryptConciergeTurn(
                  tx,
                  profile.id,
                  thread.id,
                  turn.content,
                );
                await tx.insert(conciergeTurns).values({
                  threadId: thread.id,
                  patientId: profile.id,
                  role: turn.role,
                  contentCiphertext: enc.ciphertext,
                  iv: enc.iv,
                  authTag: enc.authTag,
                  keyVersion: enc.keyVersion,
                  extractedPreferencesSnapshot: criteria,
                  recommendedClinicIds: turn.recommendedClinicIds,
                  handoffToGuide: turn.handoffToGuide,
                });
              }
            }

            const unlockedClinicIds = await loadPatientUnlockedClinicIds(
              tx,
              profile.id,
            );
            if (
              request.body.targetClinicId &&
              request.body.initialAction === "MATCHED"
            ) {
              unlockedClinicIds.add(request.body.targetClinicId);
            }

            const { clinics: foundClinics } = await searchGroundedClinics(tx, {
              criteria,
              rawMessage: criteria.treatmentQuery ?? "",
              locale,
              unlockedClinicIds,
            });

            // If patient clicked Save/Match on a clinic that was outside top 3, also include targetClinicId if verified
            const syncInput: Parameters<typeof syncQualificationAndMatches>[1] = {
              patientId: profile.id,
              criteria,
              clinics: foundClinics,
            };
            if (request.body.targetClinicId && request.body.initialAction) {
              syncInput.promoteClinicId = request.body.targetClinicId;
              syncInput.promoteAction = request.body.initialAction;
            }

            const { qualificationId, clinicsWithMatches } =
              await syncQualificationAndMatches(tx, syncInput);

            await tx
              .update(conciergeThreads)
              .set({
                qualificationId,
                extractedPreferences: criteria,
                lastRecommendedClinicIds: clinicsWithMatches.map(
                  (c) => c.clinicId,
                ),
                updatedAt: new Date(),
              })
              .where(eq(conciergeThreads.id, thread.id));

            // Reload decrypted turns for seamless continuity
            const turnRows = await tx
              .select()
              .from(conciergeTurns)
              .where(eq(conciergeTurns.threadId, thread.id))
              .orderBy(asc(conciergeTurns.createdAt));

            const turns = [];
            for (const row of turnRows) {
              const content = await deps.envelopeCrypto.decryptConciergeTurn(
                tx,
                profile.id,
                thread.id,
                {
                  ciphertext: row.contentCiphertext,
                  iv: row.iv,
                  authTag: row.authTag,
                },
              );
              turns.push({
                id: row.id,
                role: row.role as "PATIENT" | "CONCIERGE",
                content,
                handoffToGuide: row.handoffToGuide,
                createdAt: row.createdAt.toISOString(),
              });
            }

            const lastReplyTurn = [...turns]
              .reverse()
              .find((t) => t.role === "CONCIERGE");

            return {
              threadId: thread.id,
              reply: lastReplyTurn?.content ?? guestState?.lastReply ?? "",
              extractedCriteria: criteria,
              criteriaPills: buildCriteriaPills(criteria, locale),
              recommendedClinics: clinicsWithMatches,
              suggestedFollowUps: guestState?.lastFollowUps ?? [
                "Compare these clinics",
                "Talk to a Patient Guide",
              ],
              handoffToGuide: Boolean(
                guestState?.lastHandoff ?? lastReplyTurn?.handoffToGuide,
              ),
              turns,
            };
          },
        );

        if (guestId) {
          await valkey.del(`concierge:guest:${guestId}`);
          reply.clearCookie(GUEST_COOKIE_NAME, { path: "/" });
        }

        return result;
      },
    );
  };
}
