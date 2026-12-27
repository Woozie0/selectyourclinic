"use client";

import React, { useMemo, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  Calendar,
  CheckCircle2,
  Clock,
  Eye,
  HeartHandshake,
  ShieldCheck,
} from "lucide-react";
import { Badge, Card } from "@/design-system";

export interface PostConsultationOffer {
  id: string;
  confirmedPriceEur: number;
  stayDays: number;
  visitsCount: number;
  inclusions: string[];
  aftercareProtocol: string;
  clinicMessage: string;
  createdAt: string;
}

interface DetectedCategory {
  key: string;
  label: string;
  color: string;
  bg: string;
  teethHint: string;
}

const TREATMENT_CATEGORIES: Array<{
  key: string;
  label: string;
  color: string;
  bg: string;
  teethHint: string;
  pattern: RegExp;
}> = [
  {
    key: "implant",
    label: "Dental Implants",
    color: "#1D3B2F",
    bg: "#DDE6DB",
    teethHint: "Support anchors (posterior / arch)",
    pattern: /\b(implant|all[- ]?on[- ]?[46]|titanium|straumann|nobel)\b/i,
  },
  {
    key: "crown",
    label: "Crowns / Zirconia",
    color: "#A4522C",
    bg: "#F8E7DD",
    teethHint: "Full-coverage structural restorations",
    pattern: /\b(crown|zirconi|bridge|cap)\b/i,
  },
  {
    key: "veneer",
    label: "Veneers / E-Max",
    color: "#2C6E58",
    bg: "#E0F0EA",
    teethHint: "Aesthetic front smile zone (13–23 / 33–43)",
    pattern: /\b(veneer|e-?max|laminate|hollywood|smile design)\b/i,
  },
  {
    key: "extraction",
    label: "Extractions / Prep",
    color: "#8C2D19",
    bg: "#FBE7E3",
    teethHint: "Preparatory clearance where needed",
    pattern: /\b(extract|sinus|bone graft|root canal|prep)\b/i,
  },
];

export function VisualDentalPlan({
  offer,
  clinicName,
}: {
  offer: PostConsultationOffer;
  clinicName?: string;
}) {
  const reduced = useReducedMotion();
  const [showDentalMap, setShowDentalMap] = useState(true);

  const detectedCategories = useMemo<DetectedCategory[]>(() => {
    const corpus = `${offer.inclusions.join(" ")} ${offer.clinicMessage} ${offer.aftercareProtocol}`;
    const found = TREATMENT_CATEGORIES.filter((cat) =>
      cat.pattern.test(corpus),
    ).map(({ key, label, color, bg, teethHint }) => ({
      key,
      label,
      color,
      bg,
      teethHint,
    }));

    if (found.length === 0) {
      return [
        {
          key: "custom",
          label: "Personalized Clinical Plan",
          color: "#1D3B2F",
          bg: "#DDE6DB",
          teethHint: "Tailored directly from your consultation",
        },
      ];
    }
    return found;
  }, [offer]);

  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        reduced
          ? { duration: 0 }
          : { type: "spring", stiffness: 280, damping: 26 }
      }
    >
      <Card
        surface="warm-white"
        className="overflow-hidden border-[#1D3B2F]/18 shadow-[0_14px_38px_-18px_rgba(29,59,47,0.22)]"
      >
        {/* Top Confirmed Price Banner */}
        <div className="bg-[#1D3B2F] text-[#F3ECE1] px-5 py-5 md:px-6 md:py-6 flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wider text-[#E89A73]">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Post-consultation plan revealed
            </span>
            <h2 className="text-[20px] md:text-[22px] font-semibold text-[#F3ECE1]">
              {clinicName
                ? `Your personalized plan from ${clinicName}`
                : "Your personalized treatment plan"}
            </h2>
            <div className="flex flex-wrap items-center gap-3 text-[13px] text-[#F3ECE1]/80 pt-0.5">
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-[#E89A73]" aria-hidden="true" />
                {offer.stayDays} days stay
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-[#E89A73]" aria-hidden="true" />
                {offer.visitsCount} clinic visits
              </span>
            </div>
          </div>

          <div className="text-left sm:text-right">
            <p className="text-[11px] uppercase tracking-wider text-[#F3ECE1]/70">
              Confirmed total
            </p>
            <p className="tabular-price text-[30px] md:text-[34px] font-extrabold leading-none text-[#F3ECE1] mt-1">
              €{offer.confirmedPriceEur.toLocaleString("en-US")}
            </p>
          </div>
        </div>

        {/* Body: Visual Dental Map + Itemized Inclusions */}
        <div className="p-5 md:p-6 space-y-5">
          {/* Patient-friendly Visual Dental Map */}
          <div className="rounded-2xl border border-[#1D3B2F]/12 bg-[#F3ECE1]/45 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <p className="text-[13px] font-bold uppercase tracking-wider text-[#1D3B2F]">
                  Visual dental overview
                </p>
                <p className="text-[12.5px] text-[#3F594E]">
                  FDI dental arch reference with your planned treatment areas.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDentalMap((s) => !s)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#1D3B2F]/18 bg-[#FFFDF8] px-3 py-1 text-[12px] font-semibold text-[#1D3B2F] hover:bg-[#1D3B2F]/5 transition-colors cursor-pointer"
              >
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{showDentalMap ? "Hide arch map" : "Show arch map"}</span>
              </button>
            </div>

            {showDentalMap && (
              <div className="overflow-hidden rounded-xl border border-[#1D3B2F]/10 bg-white p-2">
                <img
                  src="/media/dental-map.jpeg"
                  alt="FDI 32-tooth dental arch reference chart"
                  className="w-full max-h-[210px] object-contain mx-auto"
                />
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {detectedCategories.map((cat) => (
                <div
                  key={cat.key}
                  className="inline-flex items-center gap-2 rounded-xl border border-[#1D3B2F]/10 px-3 py-1.5 text-[12.5px]"
                  style={{ backgroundColor: cat.bg }}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: cat.color }}
                    aria-hidden="true"
                  />
                  <span className="font-semibold text-[#1D3B2F]">
                    {cat.label}
                  </span>
                  <span className="text-[#3F594E] hidden sm:inline">
                    · {cat.teethHint}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Line-by-Line Included Breakdown */}
          {offer.inclusions.length > 0 && (
            <div className="space-y-2.5">
              <p className="text-[13px] font-bold uppercase tracking-wider text-[#1D3B2F]">
                Included in your confirmed plan
              </p>
              <div className="divide-y divide-[#1D3B2F]/10 rounded-2xl border border-[#1D3B2F]/12 bg-[#FFFDF8]">
                {offer.inclusions.map((item, idx) => (
                  <div
                    key={`${item}-${idx}`}
                    className="flex items-center justify-between gap-3 px-4 py-3 text-[14px]"
                  >
                    <span className="flex items-center gap-2.5 text-[#1D3B2F] font-medium">
                      <CheckCircle2
                        className="h-4 w-4 text-[#1D3B2F] shrink-0"
                        aria-hidden="true"
                      />
                      <span>{item}</span>
                    </span>
                    <Badge tone="verified">Included</Badge>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Aftercare & Clinic Note */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-2xl border border-[#1D3B2F]/12 bg-[#DDE6DB]/45 p-4 space-y-1">
              <p className="inline-flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wider text-[#1D3B2F]">
                <HeartHandshake className="h-3.5 w-3.5" aria-hidden="true" />
                Remote aftercare protocol
              </p>
              <p className="text-[13.5px] leading-relaxed text-[#1D3B2F]/90">
                {offer.aftercareProtocol}
              </p>
            </div>
            {offer.clinicMessage && (
              <div className="rounded-2xl border border-[#1D3B2F]/12 bg-[#F3ECE1]/55 p-4 space-y-1">
                <p className="text-[12px] font-bold uppercase tracking-wider text-[#A4522C]">
                  Doctor&apos;s consultation note
                </p>
                <p className="text-[13.5px] leading-relaxed text-[#1D3B2F]">
                  {offer.clinicMessage}
                </p>
              </div>
            )}
          </div>

          <p className="text-[12px] text-[#3F594E] flex items-center gap-1.5 pt-1">
            <ShieldCheck className="h-3.5 w-3.5 text-[#1D3B2F] shrink-0" aria-hidden="true" />
            <span>
              Final treatment plan and price are confirmed directly by the
              clinic following your consultation.
            </span>
          </p>
        </div>
      </Card>
    </motion.div>
  );
}
