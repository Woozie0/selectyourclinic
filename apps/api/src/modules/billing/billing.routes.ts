import { randomUUID } from "node:crypto";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { and, desc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import {
  appendCreditLedgerEntry,
  InsufficientCreditsError,
} from "../../billing/credit-ledger.js";
import { withDbContext } from "../../db/client.js";
import {
  b2bPlans,
  clinicSubscriptions,
  creditLedger,
  visibilityBoosts,
} from "../../db/schema.js";
import { PaymentRequiredError, ForbiddenError, NotFoundError } from "../../security/errors.js";
import type { AppEnv } from "../../config/env.js";
import type { createAuthGuards } from "../../security/http-guards.js";
import { writeAuditLog } from "../audit/audit.service.js";
import {
  type BillingProvider,
  LocalMockBillingProvider,
  signTestStripeWebhookPayload,
} from "./billing-provider.js";

const BOOST_CREDIT_COST = 5;

const PLAN_INCLUDED_CREDITS: Record<"VERIFIED" | "GROWTH" | "PRIORITY", number> = {
  VERIFIED: 10,
  GROWTH: 25,
  PRIORITY: 60,
};

export function createBillingRoutes(deps: {
  env: AppEnv;
  guards: ReturnType<typeof createAuthGuards>;
  billingProvider: BillingProvider;
  dispatchStripeWebhook?: (params: {
    rawBody: Buffer;
    signature: string;
  }) => Promise<{ statusCode: number; body: unknown }>;
}): FastifyPluginAsyncZod {
  return async (app) => {
    const clinicAdminOnly = [
      deps.guards.requireAuth,
      deps.guards.requireMfaForPrivilegedRoles,
      deps.guards.requireRoles(["CLINIC_ADMIN"]),
    ];

    // GET /api/v1/clinic-portal/billing/summary
    app.get(
      "/billing/summary",
      {
        preHandler: clinicAdminOnly,
        schema: {
          tags: ["Billing (B2B)"],
          summary: "Get own clinic subscription, credit balance, ledger, and boosts",
          response: {
            200: z.object({
              activePlanTier: z.enum(["VERIFIED", "GROWTH", "PRIORITY"]).nullable(),
              subscriptionStatus: z
                .enum(["ACTIVE", "PAST_DUE", "CANCELED", "TRIALING"])
                .nullable(),
              creditBalance: z.number().int(),
              recentLedger: z.array(
                z.object({
                  id: z.string().uuid(),
                  delta: z.number().int(),
                  balanceAfter: z.number().int(),
                  reason: z.string(),
                  createdAt: z.string(),
                }),
              ),
              activeBoosts: z.array(
                z.object({
                  id: z.string().uuid(),
                  targetTreatmentId: z.string().uuid().nullable(),
                  startsAt: z.string(),
                  endsAt: z.string(),
                  budgetCapEurCents: z.number().int(),
                }),
              ),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          {
            userId: actor.userId,
            role: actor.role,
            clinicId: actor.clinicId,
          },
          async (tx) => {
            const [sub] = await tx
              .select({
                tier: b2bPlans.tier,
                status: clinicSubscriptions.status,
              })
              .from(clinicSubscriptions)
              .innerJoin(b2bPlans, eq(clinicSubscriptions.planId, b2bPlans.id))
              .where(eq(clinicSubscriptions.clinicId, actor.clinicId!))
              .orderBy(desc(clinicSubscriptions.createdAt))
              .limit(1);

            const ledgerRows = await tx
              .select()
              .from(creditLedger)
              .where(eq(creditLedger.clinicId, actor.clinicId!))
              .orderBy(desc(creditLedger.createdAt), desc(creditLedger.id))
              .limit(20);

            const now = new Date();
            const boosts = await tx
              .select()
              .from(visibilityBoosts)
              .where(
                and(
                  eq(visibilityBoosts.clinicId, actor.clinicId!),
                  eq(visibilityBoosts.isActive, true),
                  lte(visibilityBoosts.startsAt, now),
                  gte(visibilityBoosts.endsAt, now),
                ),
              );

            return {
              activePlanTier: sub?.tier ?? null,
              subscriptionStatus: sub?.status ?? null,
              creditBalance: ledgerRows[0]?.balanceAfter ?? 0,
              recentLedger: ledgerRows.map((l) => ({
                id: l.id,
                delta: l.delta,
                balanceAfter: l.balanceAfter,
                reason: l.reason,
                createdAt: l.createdAt.toISOString(),
              })),
              activeBoosts: boosts.map((b) => ({
                id: b.id,
                targetTreatmentId: b.targetTreatmentId,
                startsAt: b.startsAt.toISOString(),
                endsAt: b.endsAt.toISOString(),
                budgetCapEurCents: b.budgetCapEurCents,
              })),
            };
          },
        );
      },
    );

    // POST /api/v1/clinic-portal/billing/checkout
    app.post(
      "/billing/checkout",
      {
        preHandler: clinicAdminOnly,
        schema: {
          tags: ["Billing (B2B)"],
          summary: "Create B2B checkout session for plan upgrade or credit pack",
          body: z.object({
            kind: z.enum(["PLAN_UPGRADE", "CREDIT_PACK"]),
            targetTier: z.enum(["VERIFIED", "GROWTH", "PRIORITY"]).optional(),
            creditsAmount: z.number().int().min(1).max(500).optional(),
            successUrl: z.string().url(),
            cancelUrl: z.string().url(),
          }),
          response: {
            201: z.object({
              checkoutSessionId: z.string(),
              checkoutUrl: z.string().url(),
              provider: z.enum(["mock", "stripe"]),
            }),
          },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        const session = await deps.billingProvider.createCheckoutSession({
          clinicId: actor.clinicId!,
          kind: request.body.kind,
          ...(request.body.targetTier
            ? { targetTier: request.body.targetTier }
            : {}),
          ...(request.body.creditsAmount
            ? { creditsAmount: request.body.creditsAmount }
            : {}),
          successUrl: request.body.successUrl,
          cancelUrl: request.body.cancelUrl,
        });
        return reply.code(201).send(session);
      },
    );

    // POST /api/v1/clinic-portal/billing/boosts
    app.post(
      "/billing/boosts",
      {
        preHandler: clinicAdminOnly,
        schema: {
          tags: ["Billing (B2B)"],
          summary:
            "Activate a time-bounded visibility boost by atomically debiting credits",
          body: z.object({
            targetTreatmentId: z.string().uuid().nullable().optional(),
            durationDays: z.number().int().min(1).max(30).default(7),
            budgetCapEurCents: z.number().int().min(1000).max(500000),
            idempotencyKey: z.string().min(4).max(128).optional(),
          }),
          response: {
            201: z.object({
              boostId: z.string().uuid(),
              creditsDebited: z.number().int(),
              balanceAfter: z.number().int(),
              startsAt: z.string(),
              endsAt: z.string(),
            }),
          },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        const idempKey =
          request.body.idempotencyKey ?? `boost:${actor.clinicId}:${randomUUID()}`;
        const now = new Date();
        const endsAt = new Date(
          now.getTime() + request.body.durationDays * 24 * 3600 * 1000,
        );
        const boostId = randomUUID();

        try {
          const result = await withDbContext(
            {
              userId: actor.userId,
              role: actor.role,
              clinicId: actor.clinicId,
            },
            async (tx) => {
              const ledgerEntry = await appendCreditLedgerEntry(tx, {
                clinicId: actor.clinicId!,
                delta: -BOOST_CREDIT_COST,
                reason: "LEAD_UNLOCK",
                idempotencyKey: idempKey,
                referenceId: boostId,
              });

              const [boost] = await tx
                .insert(visibilityBoosts)
                .values({
                  id: boostId,
                  clinicId: actor.clinicId!,
                  targetTreatmentId: request.body.targetTreatmentId ?? null,
                  startsAt: now,
                  endsAt,
                  budgetCapEurCents: request.body.budgetCapEurCents,
                  isActive: true,
                })
                .returning();

              await writeAuditLog(tx, {
                actorUserId: actor.userId,
                actorRole: actor.role,
                action: "B2B_BOOST_PURCHASED",
                resourceType: "visibility_boost",
                resourceId: boost!.id,
                clinicId: actor.clinicId!,
                metadata: {
                  creditsDebited: BOOST_CREDIT_COST,
                  durationDays: request.body.durationDays,
                },
              });

              return {
                boostId: boost!.id,
                creditsDebited: BOOST_CREDIT_COST,
                balanceAfter: ledgerEntry!.balanceAfter,
                startsAt: boost!.startsAt.toISOString(),
                endsAt: boost!.endsAt.toISOString(),
              };
            },
          );

          return reply.code(201).send(result);
        } catch (err) {
          if (err instanceof InsufficientCreditsError) {
            throw new PaymentRequiredError(err.message);
          }
          throw err;
        }
      },
    );

    // POST /api/v1/clinic-portal/billing/simulate-checkout (strictly dev/test 0 EUR)
    if (deps.env.NODE_ENV !== "production") {
      app.post(
        "/billing/simulate-checkout",
        {
          preHandler: clinicAdminOnly,
          schema: {
            tags: ["Billing (B2B)"],
            summary:
              "Local dev/test only: dispatches HMAC-signed Stripe webhook for a mock checkout session",
            body: z.object({
              checkoutSessionId: z.string().min(4).max(128),
            }),
            response: {
              200: z.object({
                received: z.literal(true),
                deduplicated: z.boolean(),
                balanceAfter: z.number().int().nullable(),
              }),
            },
          },
        },
        async (request) => {
          const actor = request.actor!;
          if (
            !(deps.billingProvider instanceof LocalMockBillingProvider) ||
            !deps.dispatchStripeWebhook
          ) {
            throw new ForbiddenError(
              "Local checkout simulator is unavailable for current billing provider",
            );
          }

          const session = deps.billingProvider.getMockCheckoutSession(
            request.body.checkoutSessionId,
          );
          if (!session) {
            throw new NotFoundError("Checkout session not found or expired");
          }
          if (session.clinicId !== actor.clinicId) {
            throw new ForbiddenError(
              "Checkout session does not belong to your clinic",
            );
          }

          const creditsToGrant =
            session.kind === "CREDIT_PACK"
              ? (session.creditsAmount ?? 10)
              : PLAN_INCLUDED_CREDITS[session.targetTier ?? "GROWTH"];

          const eventPayload = {
            id: `evt_mock_${request.body.checkoutSessionId}`,
            type: "checkout.session.completed",
            data: {
              object: {
                clinicId: actor.clinicId,
                creditsToGrant,
                ...(session.kind === "PLAN_UPGRADE" && session.targetTier
                  ? { tier: session.targetTier }
                  : {}),
              },
            },
          };

          const rawBody = Buffer.from(JSON.stringify(eventPayload), "utf8");
          const signature = signTestStripeWebhookPayload(
            rawBody,
            deps.env.STRIPE_WEBHOOK_SECRET,
          );

          const webhookRes = await deps.dispatchStripeWebhook({
            rawBody,
            signature,
          });
          if (webhookRes.statusCode !== 200) {
            throw new ForbiddenError("Simulated Stripe webhook rejected");
          }

          return webhookRes.body as {
            received: true;
            deduplicated: boolean;
            balanceAfter: number | null;
          };
        },
      );
    }
  };
}
