"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, CheckCircle2, Lock } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RequirePatientAuth } from "@/components/RequirePatientAuth";
import {
  Badge,
  Button,
  Card,
  ClinicLogo,
  EmptyState,
  Skeleton,
} from "@/design-system";
import { apiRequest } from "@/lib/api-client";

interface CompareClinic {
  id: string;
  clinicName: string;
  logoUrl: string | null;
  logoSurfaceTone: "LIGHT" | "DARK";
  city: string;
  district: string;
  suitabilityScore: number;
  isFeaturedPartner: boolean;
  pricingLocked: boolean;
  aftercarePolicy: string;
  accreditations: string[];
  fitReasons: Array<{ code: string; label: string }>;
  indicativeRange: {
    pricingLocked: boolean;
    priceMinEur?: number;
    priceMaxEur?: number;
    stayDaysMin: number;
    stayDaysMax: number;
    visitsCount: number;
    remoteAftercareIncluded: boolean;
    priceConfirmedByClinicDisclaimer: string;
  } | null;
}

function CompareView() {
  const params = useSearchParams();
  const ids = params.get("ids") ?? "";
  const [items, setItems] = useState<CompareClinic[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!ids) {
      setLoading(false);
      return;
    }
    (async () => {
      try {
        const res = await apiRequest<{ items: CompareClinic[] }>(
          `/api/v1/matches/compare?ids=${encodeURIComponent(ids)}`,
        );
        setItems(res.items);
      } finally {
        setLoading(false);
      }
    })();
  }, [ids]);

  return (
    <div className="mx-auto max-w-[1280px] px-4 md:px-8 py-8 space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <Link
            href="/matches"
            className="inline-flex items-center gap-1.5 text-[15px] font-semibold text-[#A4522C] mb-2"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to My Matches
          </Link>
          <h1 className="text-[28px] md:text-[34px] font-semibold text-[#1D3B2F]">
            Compare suitable clinics<span className="text-[#C4693F]">.</span>
          </h1>
        </div>
      </div>

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 className="h-6 w-6" />}
          title="Select clinics to compare"
          description="Choose 2 to 4 clinics from your saved or matched list to inspect prices, travel duration, and aftercare side by side."
          action={
            <Link href="/matches">
              <Button size="lg">Go to My Matches</Button>
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {items.map((c, idx) => (
            <Card
              key={c.id}
              surface="warm-white"
              bestFitBadge={idx === 0}
              className="p-6 space-y-5 flex flex-col justify-between"
            >
              <div className="space-y-4">
                <div className="space-y-3">
                  <ClinicLogo
                    logoUrl={c.logoUrl}
                    logoSurfaceTone={c.logoSurfaceTone}
                    clinicName={c.clinicName}
                    size="md"
                  />
                  <div>
                    <h2 className="text-[22px] font-semibold text-[#1D3B2F]">
                      {c.clinicName}
                    </h2>
                    <p className="text-[14px] text-[#3F594E]">
                      {c.district}, {c.city}
                    </p>
                  </div>
                </div>

                {c.indicativeRange &&
                !c.pricingLocked &&
                c.indicativeRange.priceMinEur !== undefined &&
                c.indicativeRange.priceMaxEur !== undefined ? (
                  <div className="pt-2 border-t border-[#1D3B2F]/10">
                    <span className="block text-[12px] text-[#3F594E]">
                      Indicative range
                    </span>
                    <p className="tabular-price text-[26px] font-extrabold text-[#1D3B2F]">
                      €{c.indicativeRange.priceMinEur.toLocaleString("en-US")}
                    </p>
                    <p className="tabular-price text-[13px] text-[#3F594E]">
                      up to €
                      {c.indicativeRange.priceMaxEur.toLocaleString("en-US")}
                    </p>
                  </div>
                ) : (
                  <div className="pt-2 border-t border-[#1D3B2F]/10">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C4693F]/30 bg-[#F3ECE1] px-2.5 py-1 text-[12px] font-semibold text-[#A4522C]">
                      <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>Pricing unlocked after match</span>
                    </span>
                  </div>
                )}

                <dl className="space-y-2.5 text-[14px] pt-2 border-t border-[#1D3B2F]/10">
                  <div>
                    <dt className="text-[#3F594E]">Suitability</dt>
                    <dd className="font-bold text-[#A4522C] tabular-price">
                      {c.suitabilityScore}% match
                    </dd>
                  </div>
                  {c.indicativeRange && (
                    <>
                      <div>
                        <dt className="text-[#3F594E]">Stay &amp; Visits</dt>
                        <dd className="font-semibold text-[#1D3B2F]">
                          {c.indicativeRange.stayDaysMin}–
                          {c.indicativeRange.stayDaysMax} days ·{" "}
                          {c.indicativeRange.visitsCount} visits
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[#3F594E]">Aftercare</dt>
                        <dd className="font-semibold text-[#1D3B2F]">
                          {c.aftercarePolicy}
                        </dd>
                      </div>
                    </>
                  )}
                  <div>
                    <dt className="text-[#3F594E]">Accreditations</dt>
                    <dd className="flex flex-wrap gap-1 mt-1">
                      {c.accreditations.length > 0 ? (
                        c.accreditations.map((a) => (
                          <Badge key={a} tone="verified">
                            {a}
                          </Badge>
                        ))
                      ) : (
                        <span className="text-[#3F594E]">Verified</span>
                      )}
                    </dd>
                  </div>
                </dl>
              </div>

              <p className="text-[12px] text-[#3F594E] pt-3 border-t border-[#1D3B2F]/10">
                Treatment prices are set and confirmed by each clinic.
              </p>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export default function ComparePage() {
  return (
    <AppShell>
      <RequirePatientAuth>
        <Suspense fallback={<div className="p-8 text-center">Loading…</div>}>
          <CompareView />
        </Suspense>
      </RequirePatientAuth>
    </AppShell>
  );
}
