"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Coins,
  CreditCard,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import { ClinicPortalShell } from "@/components/ClinicPortalShell";
import { Badge, Button, Card, Skeleton, useToast } from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

interface BillingSummary {
  activePlanTier: "VERIFIED" | "GROWTH" | "PRIORITY" | null;
  subscriptionStatus: "ACTIVE" | "PAST_DUE" | "CANCELED" | "TRIALING" | null;
  creditBalance: number;
  recentLedger: Array<{
    id: string;
    delta: number;
    balanceAfter: number;
    reason: string;
    createdAt: string;
  }>;
  activeBoosts: Array<{
    id: string;
    targetTreatmentId: string | null;
    startsAt: string;
    endsAt: string;
    budgetCapEurCents: number;
  }>;
}

interface TreatmentCatalogItem {
  id: string;
  slug: string;
  nameEn: string;
  category: string;
}

const PLANS = [
  {
    tier: "VERIFIED" as const,
    name: "Verified",
    priceLabel: "€290 / mo",
    offerCost: "2 credits / offer",
    included: "10 credits/mo included · Verified clinic badge",
  },
  {
    tier: "GROWTH" as const,
    name: "Growth",
    priceLabel: "€690 / mo",
    offerCost: "1 credit / offer",
    included: "25 credits/mo included · Reduced offer unlock cost",
  },
  {
    tier: "PRIORITY" as const,
    name: "Priority",
    priceLabel: "€1,290 / mo",
    offerCost: "1 credit / offer",
    included: "60 credits/mo included · Multi-coordinator support",
  },
];

const CREDIT_PACKS = [
  { credits: 10, priceEur: 190 },
  { credits: 25, priceEur: 425 },
  { credits: 50, priceEur: 790 },
];

export default function ClinicPortalBillingPage() {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const isAdmin = user?.role === "CLINIC_ADMIN";

  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [treatments, setTreatments] = useState<TreatmentCatalogItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [pendingCheckout, setPendingCheckout] = useState<{
    sessionId: string;
    description: string;
    provider: "mock" | "stripe";
  } | null>(null);
  const [simulating, setSimulating] = useState(false);

  // Boost state
  const [boostTreatmentId, setBoostTreatmentId] = useState("");
  const [boostDays, setBoostDays] = useState("7");
  const [boostCapEur, setBoostCapEur] = useState("250");
  const [creatingBoost, setCreatingBoost] = useState(false);

  const loadData = useCallback(async () => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    try {
      const [sumRes, catRes] = await Promise.all([
        apiRequest<BillingSummary>("/api/v1/clinic-portal/billing/summary"),
        apiRequest<{ items: TreatmentCatalogItem[] }>(
          "/api/v1/clinic-portal/treatments-catalog",
        ),
      ]);
      setSummary(sumRes);
      setTreatments(catRes.items);
    } catch (err) {
      if (err instanceof ApiError) {
        pushToast(err.detail, "error");
      }
    } finally {
      setLoading(false);
    }
  }, [isAdmin, pushToast]);

  useEffect(() => {
    if (!user || (user.mfaRequired && !user.mfaVerified)) return;
    void loadData();
  }, [user, loadData]);

  async function startCheckout(input: {
    kind: "PLAN_UPGRADE" | "CREDIT_PACK";
    targetTier?: "VERIFIED" | "GROWTH" | "PRIORITY";
    creditsAmount?: number;
    description: string;
  }) {
    try {
      const origin =
        typeof window !== "undefined"
          ? window.location.origin
          : "http://localhost:3000";
      const res = await apiRequest<{
        checkoutSessionId: string;
        checkoutUrl: string;
        provider: "mock" | "stripe";
      }>("/api/v1/clinic-portal/billing/checkout", {
        method: "POST",
        body: {
          kind: input.kind,
          ...(input.targetTier ? { targetTier: input.targetTier } : {}),
          ...(input.creditsAmount ? { creditsAmount: input.creditsAmount } : {}),
          successUrl: `${origin}/clinic-portal/billing`,
          cancelUrl: `${origin}/clinic-portal/billing`,
        },
      });
      if (res.provider === "mock") {
        setPendingCheckout({
          sessionId: res.checkoutSessionId,
          description: input.description,
          provider: res.provider,
        });
      } else {
        window.location.href = res.checkoutUrl;
      }
    } catch (err) {
      if (err instanceof ApiError) {
        pushToast(err.detail, "error");
      }
    }
  }

  async function simulatePaidWebhook() {
    if (!pendingCheckout) return;
    setSimulating(true);
    try {
      const res = await apiRequest<{
        received: true;
        deduplicated: boolean;
        balanceAfter: number | null;
      }>("/api/v1/clinic-portal/billing/simulate-checkout", {
        method: "POST",
        body: { checkoutSessionId: pendingCheckout.sessionId },
      });
      pushToast(
        res.deduplicated
          ? "Webhook deduplicated idempotently."
          : `Payment confirmed via HMAC webhook (balance: ${res.balanceAfter ?? "updated"}).`,
        "success",
      );
      setPendingCheckout(null);
      await loadData();
    } catch (err) {
      if (err instanceof ApiError) {
        pushToast(err.detail, "error");
      }
    } finally {
      setSimulating(false);
    }
  }

  async function handleCreateBoost(e: React.FormEvent) {
    e.preventDefault();
    setCreatingBoost(true);
    try {
      const res = await apiRequest<{
        boostId: string;
        creditsDebited: number;
        balanceAfter: number;
      }>("/api/v1/clinic-portal/billing/boosts", {
        method: "POST",
        body: {
          targetTreatmentId: boostTreatmentId || null,
          durationDays: Number.parseInt(boostDays, 10),
          budgetCapEurCents: Number.parseInt(boostCapEur, 10) * 100,
        },
      });
      pushToast(
        `Visibility boost activated (-${res.creditsDebited} credits, balance ${res.balanceAfter}).`,
        "success",
      );
      await loadData();
    } catch (err) {
      if (err instanceof ApiError) {
        pushToast(err.detail, "error");
      }
    } finally {
      setCreatingBoost(false);
    }
  }

  return (
    <ClinicPortalShell>
      {!isAdmin ? (
        <Card surface="warm-white" className="p-6 md:p-8 space-y-3 max-w-xl">
          <div className="inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-[#C4693F]/15 text-[#A4522C]">
            <ShieldAlert className="h-5 w-5" aria-hidden="true" />
          </div>
          <h1 className="text-[22px] font-semibold text-[#1D3B2F]">
            B2B billing is restricted to Clinic Admin
          </h1>
          <p className="text-[15px] text-[#3F594E]">
            Your account carries the <code className="font-mono">CLINIC_STAFF</code>{" "}
            role. Subscriptions, credit purchases, financial ledger inspection, and boost purchases require a{" "}
            <code className="font-mono">CLINIC_ADMIN</code> account.
          </p>
        </Card>
      ) : loading || !summary ? (
        <div className="space-y-4">
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <h1 className="text-[28px] md:text-[34px] font-semibold text-[#1D3B2F] leading-tight">
                Billing, credits{" "}
                <span className="font-editorial-italic text-[#A4522C] text-[1.06em]">
                  &amp; transparent
                </span>{" "}
                boosts.
              </h1>
              <p className="text-[15px] text-[#3F594E] mt-1">
                Every credit movement is recorded in an immutable append-only ledger.
              </p>
            </div>
            <Card
              surface="warm-white"
              className="px-5 py-3.5 flex items-center gap-3 shrink-0"
            >
              <Coins className="h-6 w-6 text-[#C4693F]" aria-hidden="true" />
              <div>
                <span className="block text-[11px] font-bold uppercase tracking-wider text-[#3F594E]">
                  Available balance
                </span>
                <span
                  data-testid="clinic-credit-balance"
                  className="tabular-price text-[24px] font-extrabold text-[#1D3B2F]"
                >
                  {summary.creditBalance} credits
                </span>
              </div>
            </Card>
          </div>

          {/* Local Mock Stripe Test Verification Panel */}
          {pendingCheckout && (
            <Card
              surface="warm-white"
              className="p-5 border-2 border-[#C4693F]/50 bg-[#FFF8F3] space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <Badge tone="featured">Local 0 EUR Stripe Simulator</Badge>
                  <p className="text-[16px] font-semibold text-[#1D3B2F] mt-1">
                    Ready to complete: {pendingCheckout.description}
                  </p>
                  <p className="text-[12px] font-mono text-[#3F594E]">
                    Session {pendingCheckout.sessionId} · Signs real HMAC-SHA256 Stripe-Signature webhook
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    onClick={() => setPendingCheckout(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    size="md"
                    loading={simulating}
                    onClick={simulatePaidWebhook}
                  >
                    Simulate successful payment
                  </Button>
                </div>
              </div>
            </Card>
          )}

          {/* B2B Plans */}
          <Card surface="warm-white" className="p-5 md:p-6 space-y-4">
            <h2 className="text-[20px] font-semibold text-[#1D3B2F] inline-flex items-center gap-2">
              <CreditCard className="h-5 w-5 text-[#1D3B2F]" aria-hidden="true" />
              B2B Partner Plans
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {PLANS.map((plan) => {
                const isCurrent = summary.activePlanTier === plan.tier;
                return (
                  <div
                    key={plan.tier}
                    className={[
                      "rounded-2xl border p-4 flex flex-col justify-between gap-4",
                      isCurrent
                        ? "border-[#1D3B2F] bg-[#F3ECE1]/65"
                        : "border-[#1D3B2F]/14 bg-[#FFFDF8]",
                    ].join(" ")}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[18px] font-semibold text-[#1D3B2F]">
                          {plan.name}
                        </span>
                        {isCurrent && <Badge tone="verified">Active</Badge>}
                      </div>
                      <p className="tabular-price text-[22px] font-extrabold text-[#1D3B2F]">
                        {plan.priceLabel}
                      </p>
                      <p className="text-[13px] font-semibold text-[#A4522C]">
                        {plan.offerCost}
                      </p>
                      <p className="text-[13px] text-[#3F594E]">
                        {plan.included}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="md"
                      variant={isCurrent ? "secondary" : "primary"}
                      disabled={isCurrent}
                      onClick={() =>
                        startCheckout({
                          kind: "PLAN_UPGRADE",
                          targetTier: plan.tier,
                          description: `${plan.name} Plan (${plan.priceLabel})`,
                        })
                      }
                    >
                      {isCurrent ? "Current plan" : `Select ${plan.name}`}
                    </Button>
                  </div>
                );
              })}
            </div>
          </Card>

          {/* Credit Packs + Visibility Boost Split */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card surface="warm-white" className="p-5 md:p-6 space-y-4">
              <h2 className="text-[19px] font-semibold text-[#1D3B2F]">
                Top up B2B credit packs
              </h2>
              <p className="text-[14px] text-[#3F594E]">
                Credits never expire and unlock structured patient quotes or bounded visibility boosts.
              </p>
              <div className="space-y-2.5">
                {CREDIT_PACKS.map((pack) => (
                  <div
                    key={pack.credits}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-[#1D3B2F]/12 bg-[#FFFDF8] p-3.5"
                  >
                    <div>
                      <p className="text-[16px] font-semibold text-[#1D3B2F]">
                        {pack.credits} credits
                      </p>
                      <p className="text-[13px] text-[#3F594E]">
                        €{pack.priceEur} one-time pack
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="md"
                      onClick={() =>
                        startCheckout({
                          kind: "CREDIT_PACK",
                          creditsAmount: pack.credits,
                          description: `${pack.credits}-credit pack (€${pack.priceEur})`,
                        })
                      }
                    >
                      Buy +{pack.credits} credits
                    </Button>
                  </div>
                ))}
              </div>
            </Card>

            <Card surface="warm-white" className="p-5 md:p-6 space-y-4">
              <div className="space-y-1">
                <h2 className="text-[19px] font-semibold text-[#1D3B2F] inline-flex items-center gap-2">
                  <TrendingUp
                    className="h-5 w-5 text-[#C4693F]"
                    aria-hidden="true"
                  />
                  Visibility boost manager
                </h2>
                <p className="text-[13px] text-[#3F594E]">
                  Strict anti pay-to-win rule: boosts apply{" "}
                  <strong>only when clinical suitability is ≥ 60%</strong>, are
                  hard-capped at <strong>+10 score points</strong>, and carry an
                  explicit <em>Featured Partner</em> disclosure. Cost:{" "}
                  <strong>5 credits</strong>.
                </p>
              </div>

              <form onSubmit={handleCreateBoost} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label
                      htmlFor="boost-treatment"
                      className="block text-[12px] font-semibold text-[#1D3B2F] mb-1"
                    >
                      Treatment scope
                    </label>
                    <select
                      id="boost-treatment"
                      value={boostTreatmentId}
                      onChange={(e) => setBoostTreatmentId(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-2.5 text-[13px] text-[#1D3B2F]"
                    >
                      <option value="">All active treatments</option>
                      {treatments.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.nameEn}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="boost-days"
                      className="block text-[12px] font-semibold text-[#1D3B2F] mb-1"
                    >
                      Duration (days)
                    </label>
                    <input
                      id="boost-days"
                      type="number"
                      min={1}
                      max={30}
                      value={boostDays}
                      onChange={(e) => setBoostDays(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[13px] text-[#1D3B2F]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="boost-cap"
                      className="block text-[12px] font-semibold text-[#1D3B2F] mb-1"
                    >
                      Budget cap (€)
                    </label>
                    <input
                      id="boost-cap"
                      type="number"
                      min={10}
                      max={5000}
                      value={boostCapEur}
                      onChange={(e) => setBoostCapEur(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[13px] text-[#1D3B2F]"
                    />
                  </div>
                </div>
                <Button
                  type="submit"
                  size="md"
                  loading={creatingBoost}
                  disabled={summary.creditBalance < 5}
                >
                  Activate boost (-5 credits)
                </Button>
              </form>

              {summary.activeBoosts.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-[#1D3B2F]/10">
                  <p className="text-[12px] font-bold uppercase tracking-wider text-[#3F594E]">
                    Currently active boosts ({summary.activeBoosts.length})
                  </p>
                  {summary.activeBoosts.map((b) => (
                    <div
                      key={b.id}
                      className="flex items-center justify-between text-[13px] rounded-xl bg-[#F3ECE1]/65 px-3 py-2"
                    >
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#1D3B2F]">
                        <CheckCircle2
                          className="h-3.5 w-3.5 text-[#1D3B2F]"
                          aria-hidden="true"
                        />
                        Ends {new Date(b.endsAt).toLocaleDateString()}
                      </span>
                      <span className="text-[#3F594E]">
                        Cap €{(b.budgetCapEurCents / 100).toFixed(0)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          {/* Immutable Credit Ledger (Desktop table / Mobile stacked cards) */}
          <Card surface="warm-white" className="p-5 md:p-6 space-y-4">
            <h2 className="text-[19px] font-semibold text-[#1D3B2F]">
              Immutable financial ledger (credit_ledger)
            </h2>

            {summary.recentLedger.length === 0 ? (
              <p className="text-[14px] text-[#3F594E]">No ledger entries yet.</p>
            ) : (
              <>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[14px]">
                    <thead>
                      <tr className="border-b border-[#1D3B2F]/14 text-[12px] uppercase tracking-wider text-[#3F594E]">
                        <th className="py-2.5 pr-4">Date</th>
                        <th className="py-2.5 pr-4">Reason</th>
                        <th className="py-2.5 pr-4 text-right">Delta</th>
                        <th className="py-2.5 text-right">Balance after</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.recentLedger.map((entry) => (
                        <tr
                          key={entry.id}
                          className="border-b border-[#1D3B2F]/8 last:border-0"
                        >
                          <td className="py-2.5 pr-4 text-[#3F594E]">
                            {new Date(entry.createdAt).toLocaleString()}
                          </td>
                          <td className="py-2.5 pr-4 font-semibold text-[#1D3B2F]">
                            {entry.reason}
                          </td>
                          <td
                            className={[
                              "py-2.5 pr-4 text-right font-bold tabular-price",
                              entry.delta >= 0
                                ? "text-[#1D3B2F]"
                                : "text-[#A4522C]",
                            ].join(" ")}
                          >
                            {entry.delta >= 0 ? `+${entry.delta}` : entry.delta}
                          </td>
                          <td className="py-2.5 text-right font-bold tabular-price text-[#1D3B2F]">
                            {entry.balanceAfter}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile card layout */}
                <div className="space-y-2.5 md:hidden">
                  {summary.recentLedger.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-2xl border border-[#1D3B2F]/12 bg-[#FFFDF8] p-3.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-[14px] font-semibold text-[#1D3B2F] truncate">
                          {entry.reason}
                        </p>
                        <p className="text-[12px] text-[#3F594E]">
                          {new Date(entry.createdAt).toLocaleDateString()}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p
                          className={[
                            "tabular-price text-[15px] font-bold",
                            entry.delta >= 0
                              ? "text-[#1D3B2F]"
                              : "text-[#A4522C]",
                          ].join(" ")}
                        >
                          {entry.delta >= 0 ? `+${entry.delta}` : entry.delta}
                        </p>
                        <p className="text-[12px] text-[#3F594E]">
                          Bal: {entry.balanceAfter}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </Card>
        </div>
      )}
    </ClinicPortalShell>
  );
}
