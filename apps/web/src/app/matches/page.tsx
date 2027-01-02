"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import {
  CheckCircle2,
  GitCompare,
  HeartHandshake,
  Lock,
  MessageSquare,
  ShieldCheck,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { BlurredPriceReveal } from "@/components/BlurredPriceReveal";
import { RequirePatientAuth } from "@/components/RequirePatientAuth";
import { ShareReferralCard } from "@/components/ShareReferralCard";
import {
  Badge,
  Button,
  Card,
  ClinicLogo,
  EmptyState,
  Skeleton,
  useToast,
} from "@/design-system";
import { apiRequest } from "@/lib/api-client";

interface PatientMatchRow {
  id: string;
  clinicId: string;
  clinicName: string;
  logoUrl: string | null;
  logoSurfaceTone: "LIGHT" | "DARK";
  city: string;
  district: string;
  suitabilityScore: number;
  isFeaturedPartner: boolean;
  fitReasons: Array<{ code: string; label: string }>;
  state: string;
  pricingLocked: boolean;
  aftercarePolicy: string;
  indicativeRange: {
    pricingLocked: boolean;
    priceMinEur?: number;
    priceMaxEur?: number;
    stayDaysMin: number;
    stayDaysMax: number;
    visitsCount: number;
    remoteAftercareIncluded: boolean;
  } | null;
  offers: Array<{
    id: string;
    confirmedPriceEur: number;
    stayDays: number;
    visitsCount: number;
    inclusions: string[];
    aftercareProtocol: string;
    clinicMessage: string;
    createdAt: string;
  }>;
}

function MatchesWorkspace() {
  const router = useRouter();
  const { pushToast } = useToast();
  const [items, setItems] = useState<PatientMatchRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"active" | "saved">("active");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ items: PatientMatchRow[] }>(
        "/api/v1/matches/",
      );
      setItems(res.items);
    } catch {
      pushToast("Could not load your matches.", "error");
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  function toggleCompare(id: string) {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 4) {
        pushToast("You can compare up to 4 clinics at once.", "info");
        return prev;
      }
      return [...prev, id];
    });
  }

  async function promoteToMatch(id: string) {
    try {
      await apiRequest(`/api/v1/matches/${id}/action`, {
        method: "POST",
        body: { action: "MATCHED" },
      });
      pushToast("Match activated. Encrypted messaging is now open.", "success");
      await load();
    } catch {
      pushToast("Could not update match state.", "error");
    }
  }

  const activeList = items.filter((m) =>
    ["MATCHED", "OFFER_SENT", "CONSULTATION_BOOKED"].includes(m.state),
  );
  const savedList = items.filter((m) => m.state === "SAVED");
  const displayed = tab === "active" ? activeList : savedList;

  return (
    <div className="mx-auto max-w-[1160px] px-4 md:px-8 py-8 space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] md:text-[34px] font-semibold text-[#1D3B2F]">
            <span className="font-editorial-italic text-[#C4693F]">Your</span>{" "}
            matches &amp; offers<span className="text-[#C4693F]">.</span>
          </h1>
          <p className="text-[16px] text-[#3F594E]">
            Select 2 to 4 clinics to compare side by side, or open encrypted
            chat.
          </p>
        </div>

        <Button
          variant="secondary"
          size="md"
          disabled={selectedIds.length < 2}
          onClick={() =>
            router.push(`/compare?ids=${encodeURIComponent(selectedIds.join(","))}`)
          }
        >
          <GitCompare className="h-4 w-4 inline mr-1.5" />
          Compare selected ({selectedIds.length}/4)
        </Button>
      </div>

      <div className="flex items-start gap-2.5 rounded-2xl border border-[#1D3B2F]/12 bg-[#FFFDF8] px-4 py-3 text-[13.5px] leading-relaxed text-[#3F594E]">
        <ShieldCheck
          className="h-4 w-4 shrink-0 mt-0.5 text-[#1D3B2F]"
          aria-hidden="true"
        />
        <p>
          We do not share your name, email, or personal details with any clinic
          until you approve the match and choose that clinic. Until then,
          clinics only see your case number.
        </p>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-[#1D3B2F]/12 pb-3">
        <button
          type="button"
          onClick={() => setTab("active")}
          className={[
            "rounded-full px-4 py-2 text-[15px] font-semibold cursor-pointer",
            tab === "active"
              ? "bg-[#1D3B2F] text-[#F3ECE1]"
              : "text-[#3F594E] hover:bg-[#1D3B2F]/8",
          ].join(" ")}
        >
          Active Matches &amp; Offers ({activeList.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("saved")}
          className={[
            "rounded-full px-4 py-2 text-[15px] font-semibold cursor-pointer",
            tab === "saved"
              ? "bg-[#1D3B2F] text-[#F3ECE1]"
              : "text-[#3F594E] hover:bg-[#1D3B2F]/8",
          ].join(" ")}
        >
          Saved ({savedList.length})
        </button>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
        </div>
      ) : displayed.length === 0 ? (
        <EmptyState
          icon={<HeartHandshake className="h-6 w-6" />}
          title={
            tab === "active"
              ? "No active matches yet"
              : "No saved clinics yet"
          }
          description="Explore your matched clinics in Discover to save favourites or open direct encrypted messaging."
          action={
            <Link href="/discover">
              <Button size="lg">Go to Discover</Button>
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {displayed.map((m) => {
            const isSelectedForCompare = selectedIds.includes(m.id);
            const latestOffer = m.offers[0] ?? null;

            return (
              <Card
                key={m.id}
                surface="warm-white"
                selected={isSelectedForCompare}
                className="p-6 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <ClinicLogo
                        logoUrl={m.logoUrl}
                        logoSurfaceTone={m.logoSurfaceTone}
                        clinicName={m.clinicName}
                        size="md"
                      />

                      <label className="inline-flex items-center gap-2 text-[14px] font-semibold text-[#1D3B2F] cursor-pointer select-none shrink-0 pt-1">
                        <input
                          type="checkbox"
                          checked={isSelectedForCompare}
                          onChange={() => toggleCompare(m.id)}
                          className="h-5 w-5 accent-[#1D3B2F]"
                        />
                        <span>Compare</span>
                      </label>
                    </div>

                    <div>
                      <div className="flex flex-wrap items-center gap-2 mb-1.5">
                        <Badge tone="verified">{m.state.replace("_", " ")}</Badge>
                        {m.isFeaturedPartner && (
                          <Badge tone="featured">Featured Partner</Badge>
                        )}
                      </div>
                      <h2 className="text-[20px] font-semibold leading-snug text-[#1D3B2F]">
                        {m.clinicName}
                      </h2>
                      <p className="text-[14px] text-[#3F594E]">
                        {m.district}, {m.city} · {m.suitabilityScore}% fit
                      </p>
                    </div>
                  </div>

                  {latestOffer ? (
                    <motion.div
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.25 }}
                      className="rounded-2xl bg-[#DDE6DB]/65 p-4 space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[13px] font-bold uppercase tracking-wide text-[#1D3B2F]">
                          Confirmed clinic offer
                        </span>
                        <span className="tabular-price text-[20px] font-extrabold text-[#1D3B2F]">
                          €{latestOffer.confirmedPriceEur.toLocaleString("en-US")}
                        </span>
                      </div>
                      <p className="text-[14px] text-[#1D3B2F]">
                        {latestOffer.stayDays} days · {latestOffer.visitsCount}{" "}
                        visits · {latestOffer.aftercareProtocol}
                      </p>
                      <p className="text-[14px] text-[#3F594E]">
                        “{latestOffer.clinicMessage}”
                      </p>
                    </motion.div>
                  ) : m.indicativeRange &&
                    !m.pricingLocked &&
                    m.indicativeRange.priceMinEur !== undefined &&
                    m.indicativeRange.priceMaxEur !== undefined ? (
                    <motion.div
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.25 }}
                      className="rounded-2xl bg-[#F3ECE1] p-3.5 space-y-1"
                    >
                      <p className="text-[15px] text-[#3F594E]">
                        Indicative range{" "}
                        <strong className="tabular-price text-[#1D3B2F]">
                          €{m.indicativeRange.priceMinEur.toLocaleString("en-US")} – €
                          {m.indicativeRange.priceMaxEur.toLocaleString("en-US")}
                        </strong>{" "}
                        · {m.indicativeRange.stayDaysMin}–
                        {m.indicativeRange.stayDaysMax} days
                      </p>
                      <p className="text-[12px] text-[#3F594E]">
                        Final price confirmed directly by the clinic.
                      </p>
                    </motion.div>
                  ) : (
                    <BlurredPriceReveal
                      variant="compact"
                      caption="Revealed after your consultation"
                    />
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-[#1D3B2F]/10">
                  {m.state === "SAVED" ? (
                    <Button
                      size="md"
                      onClick={() => void promoteToMatch(m.id)}
                    >
                      <CheckCircle2 className="h-4 w-4 inline mr-1.5" />
                      Match &amp; start consultation
                    </Button>
                  ) : (
                    <Link href={`/matches/${m.id}`} className="flex-1">
                      <Button fullWidth size="md">
                        <MessageSquare className="h-4 w-4 inline mr-1.5" />
                        Open encrypted chat
                      </Button>
                    </Link>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <ShareReferralCard />
    </div>
  );
}

export default function MatchesPage() {
  return (
    <AppShell>
      <RequirePatientAuth>
        <MatchesWorkspace />
      </RequirePatientAuth>
    </AppShell>
  );
}
