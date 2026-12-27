"use client";

import React from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Check } from "lucide-react";

interface BlurredPriceRevealProps {
  /** Compact inline preview for cards & tables, or full 3-step card for match detail */
  variant?: "compact" | "card";
  /** Optional match state to highlight the current step in "card" mode */
  matchState?: string;
  /** Optional subtitle override */
  caption?: string;
  className?: string;
}

const STEPS = [
  { key: "matched", label: "Matched" },
  { key: "consultation", label: "Consultation & photos" },
  { key: "plan", label: "Personalized plan & price" },
] as const;

export function BlurredPriceReveal({
  variant = "compact",
  matchState = "MATCHED",
  caption = "Revealed after your consultation",
  className = "",
}: BlurredPriceRevealProps) {
  const reduced = useReducedMotion();

  if (variant === "compact") {
    return (
      <div
        className={[
          "relative overflow-hidden rounded-2xl border border-[#1D3B2F]/12 bg-[#F3ECE1]/70 px-3.5 py-2.5",
          className,
        ].join(" ")}
        aria-label={caption}
      >
        {/* Synthetic placeholder skeleton blurred out — zero real pricing in DOM */}
        <div
          aria-hidden="true"
          className="flex items-center justify-between gap-3 blur-[5.5px] opacity-55 select-none pointer-events-none"
        >
          <div className="space-y-1">
            <div className="h-2.5 w-24 rounded-full bg-[#1D3B2F]/30" />
            <div className="h-2 w-16 rounded-full bg-[#3F594E]/25" />
          </div>
          <span className="tabular-price text-[18px] font-extrabold text-[#1D3B2F]">
            €0,000 – €0,000
          </span>
        </div>

        {/* Clean frosted editorial overlay — no padlock icon */}
        <div className="absolute inset-0 flex items-center justify-center bg-[#F3ECE1]/45 backdrop-blur-[2px] px-3">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#1D3B2F]/12 bg-[#FFFDF8]/92 px-3 py-1 text-[12px] font-semibold text-[#1D3B2F] shadow-[0_2px_10px_-3px_rgba(29,59,47,0.12)]">
            <span
              className="h-1.5 w-1.5 rounded-full bg-[#C4693F] motion-safe:animate-pulse shrink-0"
              aria-hidden="true"
            />
            <span>{caption}</span>
          </span>
        </div>
      </div>
    );
  }

  const isMatched =
    matchState === "MATCHED" ||
    matchState === "OFFER_SENT" ||
    matchState === "CONSULTATION_BOOKED";

  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduced ? { duration: 0 } : { duration: 0.3 }}
      className={[
        "rounded-3xl border border-[#1D3B2F]/14 bg-[#FFFDF8] p-5 md:p-6 space-y-5 shadow-[0_8px_28px_-14px_rgba(29,59,47,0.14)]",
        className,
      ].join(" ")}
    >
      {/* Calm 3-Step Journey Header */}
      <div className="grid grid-cols-3 gap-2">
        {STEPS.map((step, idx) => {
          const completed = idx === 0 && isMatched;
          const active = idx === 1 && isMatched;
          return (
            <div key={step.key} className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <span
                  className={[
                    "flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold shrink-0",
                    completed
                      ? "bg-[#1D3B2F] text-[#F3ECE1]"
                      : active
                        ? "bg-[#C4693F] text-[#FFFDF8]"
                        : "bg-[#1D3B2F]/10 text-[#3F594E]",
                  ].join(" ")}
                >
                  {completed ? (
                    <Check className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    idx + 1
                  )}
                </span>
                <div
                  className={[
                    "h-0.5 flex-1 rounded-full",
                    completed
                      ? "bg-[#1D3B2F]"
                      : active
                        ? "bg-[#C4693F]/45"
                        : "bg-[#1D3B2F]/10",
                  ].join(" ")}
                />
              </div>
              <p
                className={[
                  "text-[12px] leading-tight",
                  completed || active
                    ? "font-semibold text-[#1D3B2F]"
                    : "text-[#3F594E]",
                ].join(" ")}
              >
                {step.label}
              </p>
            </div>
          );
        })}
      </div>

      {/* Blurred Personalized Treatment Plan & Price Preview */}
      <div
        className="relative overflow-hidden rounded-2xl border border-[#1D3B2F]/12 bg-[#F3ECE1]/65 p-5"
        aria-label={caption}
      >
        {/* Synthetic placeholder layout — blurred, zero real price data */}
        <div
          aria-hidden="true"
          className="space-y-3 blur-[6.5px] opacity-55 select-none pointer-events-none"
        >
          <div className="flex items-baseline justify-between gap-4">
            <div className="space-y-1.5">
              <div className="h-3 w-36 rounded-full bg-[#1D3B2F]/35" />
              <div className="h-2.5 w-48 rounded-full bg-[#3F594E]/25" />
            </div>
            <span className="tabular-price text-[26px] font-extrabold text-[#1D3B2F]">
              €0,000
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#1D3B2F]/15">
            <div className="h-7 rounded-xl bg-[#FFFDF8]" />
            <div className="h-7 rounded-xl bg-[#FFFDF8]" />
          </div>
        </div>

        {/* Frosted Editorial Overlay */}
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center bg-[#F3ECE1]/50 backdrop-blur-[2.5px] px-4 py-3 gap-1.5">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#1D3B2F]/14 bg-[#FFFDF8]/95 px-3.5 py-1.5 text-[13px] font-semibold text-[#1D3B2F] shadow-xs">
            <span
              className="h-2 w-2 rounded-full bg-[#C4693F] motion-safe:animate-pulse"
              aria-hidden="true"
            />
            <span>{caption}</span>
          </span>
          <p className="max-w-md text-[12.5px] text-[#3F594E]">
            Share your dental photos or X-ray in the chat below so the clinic can
            prepare an accurate, personalized treatment plan and confirmed price.
          </p>
        </div>
      </div>
    </motion.div>
  );
}
