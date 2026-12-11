import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { B2BTier } from "@syc/shared-types";

export interface CheckoutSessionInput {
  clinicId: string;
  kind: "PLAN_UPGRADE" | "CREDIT_PACK";
  targetTier?: B2BTier;
  creditsAmount?: number;
  successUrl: string;
  cancelUrl: string;
}

export interface CheckoutSessionResult {
  checkoutSessionId: string;
  checkoutUrl: string;
  provider: "mock" | "stripe";
}

export interface BillingProvider {
  createCheckoutSession(
    input: CheckoutSessionInput,
  ): Promise<CheckoutSessionResult>;
  verifyWebhookSignature(params: {
    rawBody: Buffer;
    signatureHeader: string | undefined;
    webhookSecret: string;
    toleranceSeconds?: number;
  }): boolean;
}

/**
 * Cryptographic Stripe-Signature verification (`t=<ts>,v1=<hmac_sha256>`)
 * with 300s replay-window tolerance and constant-time comparison.
 */
export function verifyStripeWebhookSignature(params: {
  rawBody: Buffer;
  signatureHeader: string | undefined;
  webhookSecret: string;
  toleranceSeconds?: number;
  nowSeconds?: number;
}): boolean {
  if (!params.signatureHeader) return false;

  const parts = params.signatureHeader.split(",").map((s) => s.trim());
  let timestampStr: string | null = null;
  const signatures: string[] = [];

  for (const part of parts) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const k = part.slice(0, eqIdx);
    const v = part.slice(eqIdx + 1);
    if (k === "t") timestampStr = v;
    if (k === "v1") signatures.push(v);
  }

  if (!timestampStr || signatures.length === 0) return false;

  const timestamp = Number(timestampStr);
  if (!Number.isFinite(timestamp)) return false;

  const nowSec = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = params.toleranceSeconds ?? 300;
  if (Math.abs(nowSec - timestamp) > tolerance) {
    return false;
  }

  const signedPayload = Buffer.concat([
    Buffer.from(`${timestampStr}.`, "utf8"),
    params.rawBody,
  ]);
  const expectedHex = createHmac("sha256", params.webhookSecret)
    .update(signedPayload)
    .digest("hex");
  const expectedBuf = Buffer.from(expectedHex, "utf8");

  return signatures.some((sig) => {
    const sigBuf = Buffer.from(sig, "utf8");
    return (
      sigBuf.length === expectedBuf.length &&
      timingSafeEqual(sigBuf, expectedBuf)
    );
  });
}

export function signTestStripeWebhookPayload(
  rawBody: Buffer | string,
  webhookSecret: string,
  timestampSeconds = Math.floor(Date.now() / 1000),
): string {
  const buf = typeof rawBody === "string" ? Buffer.from(rawBody, "utf8") : rawBody;
  const signedPayload = Buffer.concat([
    Buffer.from(`${timestampSeconds}.`, "utf8"),
    buf,
  ]);
  const sig = createHmac("sha256", webhookSecret)
    .update(signedPayload)
    .digest("hex");
  return `t=${timestampSeconds},v1=${sig}`;
}

export class LocalMockBillingProvider implements BillingProvider {
  private readonly sessions = new Map<
    string,
    CheckoutSessionInput & { createdAt: number }
  >();

  async createCheckoutSession(
    input: CheckoutSessionInput,
  ): Promise<CheckoutSessionResult> {
    const sessionId = `cs_mock_${randomUUID()}`;
    if (this.sessions.size >= 1000) {
      const oldestKey = this.sessions.keys().next().value;
      if (oldestKey) this.sessions.delete(oldestKey);
    }
    this.sessions.set(sessionId, { ...input, createdAt: Date.now() });
    return {
      checkoutSessionId: sessionId,
      checkoutUrl: `${input.successUrl}?session_id=${sessionId}&kind=${input.kind}`,
      provider: "mock",
    };
  }

  getMockCheckoutSession(
    checkoutSessionId: string,
  ): (CheckoutSessionInput & { createdAt: number }) | null {
    return this.sessions.get(checkoutSessionId) ?? null;
  }

  verifyWebhookSignature(params: {
    rawBody: Buffer;
    signatureHeader: string | undefined;
    webhookSecret: string;
    toleranceSeconds?: number;
  }): boolean {
    return verifyStripeWebhookSignature(params);
  }
}

const PLAN_AMOUNT_EUR_CENTS: Record<B2BTier, number> = {
  VERIFIED: 29000,
  GROWTH: 69000,
  PRIORITY: 129000,
};

const CREDIT_UNIT_PRICE_EUR_CENTS = 1800;

/**
 * Real production Stripe REST Checkout adapter using Node 26 native fetch (zero SDK bloat).
 */
export class StripeBillingProvider implements BillingProvider {
  constructor(private readonly secretKey: string) {
    if (!secretKey || secretKey.length < 24) {
      throw new Error("StripeBillingProvider requires a valid STRIPE_SECRET_KEY");
    }
  }

  async createCheckoutSession(
    input: CheckoutSessionInput,
  ): Promise<CheckoutSessionResult> {
    const form = new URLSearchParams();
    form.set("success_url", `${input.successUrl}?session_id={CHECKOUT_SESSION_ID}`);
    form.set("cancel_url", input.cancelUrl);
    form.set("client_reference_id", input.clinicId);
    form.set("metadata[clinicId]", input.clinicId);
    form.set("metadata[kind]", input.kind);

    if (input.kind === "PLAN_UPGRADE") {
      const tier = input.targetTier ?? "GROWTH";
      form.set("mode", "subscription");
      form.set("metadata[tier]", tier);
      form.set("line_items[0][quantity]", "1");
      form.set("line_items[0][price_data][currency]", "eur");
      form.set(
        "line_items[0][price_data][unit_amount]",
        String(PLAN_AMOUNT_EUR_CENTS[tier]),
      );
      form.set(
        "line_items[0][price_data][product_data][name]",
        `SelectYourClinic B2B ${tier} Plan`,
      );
      form.set("line_items[0][price_data][recurring][interval]", "month");
    } else {
      const credits = input.creditsAmount ?? 10;
      form.set("mode", "payment");
      form.set("metadata[creditsToGrant]", String(credits));
      form.set("line_items[0][quantity]", "1");
      form.set("line_items[0][price_data][currency]", "eur");
      form.set(
        "line_items[0][price_data][unit_amount]",
        String(credits * CREDIT_UNIT_PRICE_EUR_CENTS),
      );
      form.set(
        "line_items[0][price_data][product_data][name]",
        `SelectYourClinic ${credits} B2B Lead Credits`,
      );
    }

    const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      throw new Error(`Stripe Checkout creation failed (${res.status})`);
    }

    const data = (await res.json()) as { id: string; url: string };
    return {
      checkoutSessionId: data.id,
      checkoutUrl: data.url,
      provider: "stripe",
    };
  }

  verifyWebhookSignature(params: {
    rawBody: Buffer;
    signatureHeader: string | undefined;
    webhookSecret: string;
    toleranceSeconds?: number;
  }): boolean {
    return verifyStripeWebhookSignature(params);
  }
}
