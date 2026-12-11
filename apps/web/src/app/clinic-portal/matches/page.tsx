"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ShieldCheck, SlidersHorizontal } from "lucide-react";
import { ClinicPortalShell } from "@/components/ClinicPortalShell";
import { Badge, Card, Skeleton } from "@/design-system";
import { apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

interface ClinicMatchRow {
  matchId: string;
  patientId: string;
  state: "MATCHED" | "OFFER_SENT" | "CONSULTATION_BOOKED" | string;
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

const FILTER_OPTIONS = [
  { value: "ALL", label: "All leads" },
  { value: "MATCHED", label: "Awaiting offer" },
  { value: "OFFER_SENT", label: "Offer sent" },
  { value: "CONSULTATION_BOOKED", label: "Booked" },
] as const;

export default function ClinicPortalMatchesPage() {
  const { user } = useAuth();
  const [items, setItems] = useState<ClinicMatchRow[]>([]);
  const [filter, setFilter] = useState<string>("ALL");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user || (user.mfaRequired && !user.mfaVerified)) return;
    let active = true;
    (async () => {
      try {
        const res = await apiRequest<{ items: ClinicMatchRow[] }>(
          "/api/v1/clinic-portal/matches",
        );
        if (active) setItems(res.items);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [user]);

  const visible =
    filter === "ALL" ? items : items.filter((m) => m.state === filter);

  return (
    <ClinicPortalShell>
      <div className="space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="text-[28px] md:text-[34px] font-semibold text-[#1D3B2F] leading-tight">
              Patient{" "}
              <span className="font-editorial-italic text-[#A4522C] text-[1.06em]">
                pipeline.
              </span>
            </h1>
            <p className="text-[15px] text-[#3F594E] mt-1">
              Review clinical suitability reasons, send transparent confirmed quotes, and communicate in real time.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <SlidersHorizontal className="h-4 w-4 text-[#3F594E] mr-1" aria-hidden="true" />
            {FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setFilter(opt.value)}
                className={[
                  "rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition-colors",
                  filter === opt.value
                    ? "bg-[#1D3B2F] text-[#F3ECE1]"
                    : "bg-[#FFFDF8] border border-[#1D3B2F]/18 text-[#1D3B2F] hover:border-[#1D3B2F]",
                ].join(" ")}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="space-y-3">
            <Skeleton className="h-36 w-full" />
            <Skeleton className="h-36 w-full" />
          </div>
        ) : visible.length === 0 ? (
          <Card surface="warm-white" className="p-8 text-center text-[#3F594E]">
            No leads in this status yet.
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {visible.map((m) => (
              <Card
                key={m.matchId}
                surface="warm-white"
                className="p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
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
                    </div>
                    <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#3F594E]">
                      <ShieldCheck className="h-3.5 w-3.5 text-[#1D3B2F]" aria-hidden="true" />
                      {m.hasActiveConsent ? "Consent active" : "Anonymized"}
                    </span>
                  </div>

                  <h2 className="text-[19px] font-semibold text-[#1D3B2F]">
                    {m.patientSummary
                      ? `${m.patientSummary.firstName} ${m.patientSummary.lastName} · ${m.patientSummary.countryCode}`
                      : `Anonymized Lead #${m.matchId.slice(0, 8)}`}
                  </h2>

                  <ul className="space-y-1 text-[13px] text-[#3F594E]">
                    {m.fitReasons.map((r) => (
                      <li key={r.code}>• {r.label}</li>
                    ))}
                  </ul>
                </div>

                <Link
                  href={`/clinic-portal/matches/${m.matchId}`}
                  className="inline-flex items-center justify-center rounded-full bg-[#1D3B2F] px-4 py-2.5 text-[14px] font-bold text-[#F3ECE1] hover:bg-[#152D23]"
                >
                  Open dossier & send offer →
                </Link>
              </Card>
            ))}
          </div>
        )}
      </div>
    </ClinicPortalShell>
  );
}
