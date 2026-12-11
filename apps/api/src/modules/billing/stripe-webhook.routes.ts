import type { FastifyPluginAsync } from "fastify";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { appendCreditLedgerEntry } from "../../billing/credit-ledger.js";
import type { AppEnv } from "../../config/env.js";
import { withDbContext } from "../../db/client.js";
import {
  b2bPlans,
  clinicSubscriptions,
  stripeWebhookEvents,
} from "../../db/schema.js";
import { BadRequestError, UnauthorizedError } from "../../security/errors.js";
import { writeAuditLog } from "../audit/audit.service.js";
import type { BillingProvider } from "./billing-provider.js";

const StripeEventSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  data: z.object({
    object: z.object({
      clinicId: z.string().uuid(),
      creditsToGrant: z.number().int().positive().optional(),
      tier: z.enum(["VERIFIED", "GROWTH", "PRIORITY"]).optional(),
      stripeCustomerId: z.string().optional(),
      stripeSubscriptionId: z.string().optional(),
    }),
  }),
});

export function createStripeWebhookRoutes(deps: {
  env: AppEnv;
  billingProvider: BillingProvider;
}): FastifyPluginAsync {
  return async (app) => {
    // Encapsulated raw-body JSON parser so exact bytes are preserved for HMAC verification
    app.addContentTypeParser(
      "application/json",
      { parseAs: "buffer" },
      (_req, body, done) => {
        done(null, body);
      },
    );

    app.post(
      "/stripe",
      async (request, reply) => {
        const rawBody = request.body;
        if (!Buffer.isBuffer(rawBody)) {
          throw new BadRequestError("Expected raw JSON buffer payload");
        }

        const sigHeader = request.headers["stripe-signature"];
        const signature = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;

        const isValid = deps.billingProvider.verifyWebhookSignature({
          rawBody,
          signatureHeader: signature,
          webhookSecret: deps.env.STRIPE_WEBHOOK_SECRET,
          toleranceSeconds: 300,
        });

        if (!isValid) {
          throw new UnauthorizedError(
            "Invalid or expired Stripe-Signature header",
            "INVALID_WEBHOOK_SIGNATURE",
          );
        }

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(rawBody.toString("utf8"));
        } catch {
          throw new BadRequestError("Malformed JSON webhook body");
        }

        const event = StripeEventSchema.parse(parsedJson);
        const obj = event.data.object;

        const outcome = await withDbContext(
          {
            userId: "00000000-0000-0000-0000-000000000000",
            role: "PLATFORM_ADMIN",
          },
          async (tx) => {
            // Atomic idempotency check using UNIQUE(stripe_event_id)
            const insertedEvent = await tx
              .insert(stripeWebhookEvents)
              .values({
                stripeEventId: event.id,
                eventType: event.type,
                payloadSummary: {
                  clinicId: obj.clinicId,
                  creditsToGrant: obj.creditsToGrant ?? null,
                  tier: obj.tier ?? null,
                },
              })
              .onConflictDoNothing({
                target: stripeWebhookEvents.stripeEventId,
              })
              .returning({ id: stripeWebhookEvents.id });

            if (insertedEvent.length === 0) {
              return { deduplicated: true, balanceAfter: null as number | null };
            }

            let balanceAfter: number | null = null;

            if (
              event.type === "checkout.session.completed" ||
              event.type === "invoice.paid"
            ) {
              if (obj.tier) {
                const [plan] = await tx
                  .select()
                  .from(b2bPlans)
                  .where(eq(b2bPlans.tier, obj.tier))
                  .limit(1);

                if (plan) {
                  const now = new Date();
                  const nextMonth = new Date(
                    now.getTime() + 30 * 24 * 3600 * 1000,
                  );
                  await tx.insert(clinicSubscriptions).values({
                    clinicId: obj.clinicId,
                    planId: plan.id,
                    stripeCustomerId:
                      obj.stripeCustomerId ?? `cus_${obj.clinicId.slice(0, 8)}`,
                    stripeSubscriptionId:
                      obj.stripeSubscriptionId ?? `sub_${event.id}`,
                    status: "ACTIVE",
                    currentPeriodStart: now,
                    currentPeriodEnd: nextMonth,
                  });
                }
              }

              const credits = obj.creditsToGrant ?? 0;
              if (credits > 0) {
                const ledger = await appendCreditLedgerEntry(tx, {
                  clinicId: obj.clinicId,
                  delta: credits,
                  reason:
                    event.type === "invoice.paid"
                      ? "SUBSCRIPTION_GRANT"
                      : "PACK_PURCHASE",
                  idempotencyKey: `stripe:${event.id}`,
                });
                balanceAfter = ledger?.balanceAfter ?? null;
              }
            }

            await writeAuditLog(tx, {
              actorUserId: null,
              actorRole: "PLATFORM_ADMIN",
              action: "STRIPE_WEBHOOK_PROCESSED",
              resourceType: "stripe_webhook_event",
              clinicId: obj.clinicId,
              metadata: {
                stripeEventId: event.id,
                eventType: event.type,
                creditsGranted: obj.creditsToGrant ?? 0,
              },
            });

            return { deduplicated: false, balanceAfter };
          },
        );

        return reply.code(200).send({
          received: true,
          deduplicated: outcome.deduplicated,
          balanceAfter: outcome.balanceAfter,
        });
      },
    );
  };
}
