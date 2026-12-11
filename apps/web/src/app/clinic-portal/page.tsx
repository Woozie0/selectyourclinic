"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Coins,
  FileCheck2,
  Send,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import {
  ClinicPortalShell,
  type ClinicPortalProfile,
} from "@/components/ClinicPortalShell";
import { Badge, Card, ClinicLogo, Skeleton } from "@/design-system";
import { apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

interface ClinicMatchRow {
  matchId: string;
  patientId: string;
  state: string;
  suitabilityScore: number;
  fitReasons: Array<{ code: string; label: string }>;
  hasActiveConsent: boolean;
  patientSummary: {
    firstName: string;
    lastName: string;
    preferredLocale: string;
    countryCode: string;
  } | null;
}

interface BillingSummary {
  activePlanTier: "VERIFIED" | "GROWTH" | "PRIORITY" | null;
  subscriptionStatus: string | null;
  creditBalance: number;
  activeBoosts: Array<{
    id: string;
    startsAt: string;
    endsAt: string;
  }>;
}

export default function ClinicPortalOverviewPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "CLINIC_ADMIN";

  const [profile, setProfile] = useState<ClinicPortalProfile | null>(null);
  const [matches, setMatches] = useState<ClinicMatchRow[]>([]);
  const [billing, setBilling] = useState<BillingSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user || (user.mfaRequired && !user.mfaVerified)) return;
    let active = true;
    (async () => {
      try {
        const [profRes, matchRes, billingRes] = await Promise.all([
          apiRequest<ClinicPortalProfile>("/api/v1/clinic-portal/profile"),
          apiRequest<{ items: ClinicMatchRow[] }>(
            "/api/v1/clinic-portal/matches",
          ),
          isAdmin
            ? apiRequest<BillingSummary>("/api/v1/clinic-portal/billing/summary")
            : Promise.resolve(null),
        ]);
        if (!active) return;
        setProfile(profRes);
        setMatches(matchRes.items);
        setBilling(billingRes);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [user, isAdmin]);

  const awaitingOffer = matches.filter((m) => m.state === "MATCHED");
  const offersSent = matches.filter(
    (m) => m.state === "OFFER_SENT" || m.state === "CONSULTATION_BOOKED",
  );

  return (
    <ClinicPortalShell>
      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
      ) : (
        <div className="space-y-6">
          {/* Identity Banner with Real ClinicLogo */}
          {profile && (
            <Card surface="warm-white" className="p-5 md:p-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4 min-w-0">
                  <ClinicLogo
                    clinicName={profile.name}
                    logoUrl={profile.logoUrl}
                    logoSurfaceTone={profile.logoSurfaceTone}
                    size="md"
                  />
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="verified">
                        {profile.verificationStatus}
                      </Badge>
                      {billing?.activePlanTier && (
                        <Badge tone="featured">
                          Tier: {billing.activePlanTier}
                        </Badge>
                      )}
                      <Badge tone="neutral">
                        {isAdmin ? "Admin access" : "Staff access"}
                      </Badge>
                    </div>
                    <h1 className="text-[24px] md:text-[30px] font-semibold text-[#1D3B2F] leading-tight">
                      {profile.name}
                    </h1>
                    <p className="text-[14px] text-[#3F594E]">
                      {profile.district}, {profile.city} · Languages:{" "}
                      {profile.languagesSpoken.map((l) => l.toUpperCase()).join(", ")}
                    </p>
                  </div>
                </div>

                <Link
                  href="/clinic-portal/matches"
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-[#1D3B2F] px-5 py-2.5 text-[14px] font-bold text-[#F3ECE1] hover:bg-[#152D23] shrink-0"
                >
                  <span>Review leads ({awaitingOffer.length})</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            </Card>
          )}

          {/* Metric Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card surface="warm-white" className="p-5 space-y-1.5">
              <div className="flex items-center justify-between text-[#3F594E]">
                <span className="text-[13px] font-semibold">Awaiting offer</span>
                <FileCheck2 className="h-4 w-4 text-[#C4693F]" aria-hidden="true" />
              </div>
              <p className="tabular-price text-[30px] font-extrabold text-[#1D3B2F]">
                {awaitingOffer.length}
              </p>
              <p className="text-[12px] text-[#3F594E]">
                Matched patients ready for quote
              </p>
            </Card>

            <Card surface="warm-white" className="p-5 space-y-1.5">
              <div className="flex items-center justify-between text-[#3F594E]">
                <span className="text-[13px] font-semibold">Offers sent</span>
                <Send className="h-4 w-4 text-[#1D3B2F]" aria-hidden="true" />
              </div>
              <p className="tabular-price text-[30px] font-extrabold text-[#1D3B2F]">
                {offersSent.length}
              </p>
              <p className="text-[12px] text-[#3F594E]">
                Confirmed plans shared directly
              </p>
            </Card>

            <Card surface="warm-white" className="p-5 space-y-1.5">
              <div className="flex items-center justify-between text-[#3F594E]">
                <span className="text-[13px] font-semibold">Credit balance</span>
                <Coins className="h-4 w-4 text-[#C4693F]" aria-hidden="true" />
              </div>
              {isAdmin ? (
                <>
                  <p className="tabular-price text-[30px] font-extrabold text-[#1D3B2F]">
                    {billing?.creditBalance ?? 0}
                  </p>
                  <Link
                    href="/clinic-portal/billing"
                    className="inline-block text-[12px] font-semibold text-[#A4522C] underline underline-offset-4"
                  >
                    Manage credits & ledger
                  </Link>
                </>
              ) : (
                <>
                  <p className="text-[16px] font-semibold text-[#3F594E]">
                    Admin only
                  </p>
                  <p className="text-[12px] text-[#3F594E]">
                    Financial ledger restricted to Admin
                  </p>
                </>
              )}
            </Card>

            <Card surface="warm-white" className="p-5 space-y-1.5">
              <div className="flex items-center justify-between text-[#3F594E]">
                <span className="text-[13px] font-semibold">Active boosts</span>
                <TrendingUp className="h-4 w-4 text-[#1D3B2F]" aria-hidden="true" />
              </div>
              {isAdmin ? (
                <>
                  <p className="tabular-price text-[30px] font-extrabold text-[#1D3B2F]">
                    {billing?.activeBoosts.length ?? 0}
                  </p>
                  <p className="text-[12px] text-[#3F594E]">
                    Suitability ≥ 60% · +10 cap
                  </p>
                </>
              ) : (
                <>
                  <p className="text-[16px] font-semibold text-[#3F594E]">
                    Admin only
                  </p>
                  <p className="text-[12px] text-[#3F594E]">
                    Managed by clinic billing admin
                  </p>
                </>
              )}
            </Card>
          </div>

          {/* Priority Leads Preview */}
          <Card surface="warm-white" className="p-5 md:p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-[20px] font-semibold text-[#1D3B2F]">
                  Incoming patient matches
                </h2>
                <p className="text-[14px] text-[#3F594E]">
                  Patient identity and vault files remain strictly protected until explicit consent.
                </p>
              </div>
              <Link
                href="/clinic-portal/matches"
                className="text-[14px] font-semibold text-[#A4522C] underline underline-offset-4 shrink-0"
              >
                View all
              </Link>
            </div>

            {matches.length === 0 ? (
              <div className="rounded-2xl bg-[#F3ECE1]/60 p-6 text-center text-[15px] text-[#3F594E]">
                No matched patients yet. Once patients match with your clinic on Discover or the Concierge, they appear here.
              </div>
            ) : (
              <div className="space-y-3">
                {matches.slice(0, 5).map((m) => (
                  <div
                    key={m.matchId}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[#1D3B2F]/12 bg-[#FFFDF8] p-4"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          tone={
                            m.state === "MATCHED"
                              ? "featured"
                              : m.state === "OFFER_SENT"
                                ? "verified"
                                : "neutral"
                          }
                        >
                          {m.state.replace("_", " ")}
                        </Badge>
                        <span className="text-[13px] font-bold text-[#A4522C]">
                          {m.suitabilityScore}% fit
                        </span>
                        {m.hasActiveConsent && (
                          <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#1D3B2F]">
                            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            Consent shared
                          </span>
                        )}
                      </div>
                      <p className="text-[16px] font-semibold text-[#1D3B2F]">
                        {m.patientSummary
                          ? `${m.patientSummary.firstName} ${m.patientSummary.lastName} (${m.patientSummary.countryCode})`
                          : `Anonymized Lead #${m.matchId.slice(0, 8)}`}
                      </p>
                      <p className="text-[13px] text-[#3F594E]">
                        {m.fitReasons.map((r) => r.label).join(" · ")}
                      </p>
                    </div>

                    <Link
                      href={`/clinic-portal/matches/${m.matchId}`}
                      className="inline-flex items-center justify-center rounded-full border border-[#1D3B2F]/25 px-4 py-2 text-[13px] font-semibold text-[#1D3B2F] hover:border-[#1D3B2F] hover:bg-[#F3ECE1]/60 shrink-0"
                    >
                      Open dossier →
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </ClinicPortalShell>
  );
}
