"use client";

import React, { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  CalendarCheck2,
  Check,
  HeartHandshake,
  Plane,
  Star,
  Stethoscope,
} from "lucide-react";
import { Badge, Button, Card, useToast } from "@/design-system";

interface TreatmentJourneyTrackerProps {
  matchId: string;
  clinicName: string;
  matchState: string;
  stayDays?: number | undefined;
  visitsCount?: number | undefined;
  aftercareProtocol?: string | undefined;
}

export function TreatmentJourneyTracker({
  matchId,
  clinicName,
  matchState,
  stayDays,
  visitsCount,
  aftercareProtocol,
}: TreatmentJourneyTrackerProps) {
  const reduced = useReducedMotion();
  const { pushToast } = useToast();

  // Verified Post-Treatment Review (only unlocked when booked/completed)
  const isBooked = matchState === "CONSULTATION_BOOKED";
  const isOfferReceived = matchState === "OFFER_SENT" || isBooked;

  const [reviewOpen, setReviewOpen] = useState(false);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [submittedReview, setSubmittedReview] = useState<{
    rating: number;
    comment: string;
  } | null>(null);

  if (!isOfferReceived) return null;

  const steps = [
    {
      key: "plan",
      icon: CalendarCheck2,
      title: "Consultation & plan confirmed",
      detail: `${clinicName} reviewed your case and shared your personalized treatment plan.`,
      status: "done" as const,
    },
    {
      key: "travel",
      icon: Plane,
      title: "Travel & arrival coordination",
      detail: stayDays
        ? `Estimated ${stayDays}-day stay. Coordinate dates & airport transfers in chat.`
        : "Coordinate your travel dates and airport transfers directly in chat.",
      status: isBooked ? ("done" as const) : ("active" as const),
    },
    {
      key: "visits",
      icon: Stethoscope,
      title: "In-clinic visits & care",
      detail: visitsCount
        ? `${visitsCount} scheduled clinic visits with your dental team.`
        : "Scheduled in-clinic appointments with your dental team.",
      status: isBooked ? ("active" as const) : ("upcoming" as const),
    },
    {
      key: "aftercare",
      icon: HeartHandshake,
      title: "Remote post-op aftercare",
      detail:
        aftercareProtocol ||
        "Follow-up check-ins with your clinic once you return home.",
      status: "upcoming" as const,
    },
  ];

  function handleReviewSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!comment.trim()) {
      pushToast("Please add a short note about your experience.", "info");
      return;
    }
    setSubmittedReview({ rating, comment: comment.trim() });
    setReviewOpen(false);
    pushToast("Thank you — your verified patient feedback was recorded.", "success");
  }

  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduced ? { duration: 0 } : { duration: 0.3 }}
      data-match-journey={matchId}
    >
      <Card surface="warm-white" className="p-5 md:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[12px] font-bold uppercase tracking-wider text-[#A4522C]">
              Your care journey
            </p>
            <h3 className="text-[19px] font-semibold text-[#1D3B2F]">
              Step-by-step treatment tracker
            </h3>
          </div>
          <Badge tone={isBooked ? "verified" : "featured"}>
            {isBooked ? "Consultation booked" : "Plan ready"}
          </Badge>
        </div>

        <ol className="space-y-3.5">
          {steps.map((step, idx) => {
            const Icon = step.icon;
            const isDone = step.status === "done";
            const isActive = step.status === "active";
            return (
              <li key={step.key} className="flex items-start gap-3.5">
                <div className="flex flex-col items-center">
                  <span
                    className={[
                      "flex h-9 w-9 items-center justify-center rounded-full border transition-colors shrink-0",
                      isDone
                        ? "bg-[#1D3B2F] border-[#1D3B2F] text-[#F3ECE1]"
                        : isActive
                          ? "bg-[#C4693F] border-[#C4693F] text-[#FFFDF8]"
                          : "bg-[#F3ECE1] border-[#1D3B2F]/18 text-[#3F594E]",
                    ].join(" ")}
                  >
                    {isDone ? (
                      <Check className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    )}
                  </span>
                  {idx < steps.length - 1 && (
                    <span
                      className={[
                        "w-0.5 h-6 mt-1 rounded-full",
                        isDone ? "bg-[#1D3B2F]/40" : "bg-[#1D3B2F]/12",
                      ].join(" ")}
                      aria-hidden="true"
                    />
                  )}
                </div>

                <div className="pt-0.5 space-y-0.5">
                  <p className="text-[15px] font-semibold text-[#1D3B2F]">
                    {step.title}
                  </p>
                  <p className="text-[13.5px] leading-relaxed text-[#3F594E]">
                    {step.detail}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>

        {/* Verified Post-Treatment Review (gated to booked/completed patients only) */}
        {isBooked && (
          <div className="pt-4 border-t border-[#1D3B2F]/10 space-y-3">
            {submittedReview ? (
              <div className="rounded-2xl bg-[#DDE6DB]/55 p-4 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-bold text-[#1D3B2F]">
                    Your verified review
                  </span>
                  <div className="flex items-center gap-0.5 text-[#C4693F]">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Star
                        key={i}
                        className={`h-4 w-4 ${i < submittedReview.rating ? "fill-current" : "opacity-30"}`}
                        aria-hidden="true"
                      />
                    ))}
                  </div>
                </div>
                <p className="text-[14px] text-[#1D3B2F]">
                  “{submittedReview.comment}”
                </p>
              </div>
            ) : !reviewOpen ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-[13.5px] text-[#3F594E]">
                  Completed your visit with {clinicName}? Share a verified
                  review to help future patients.
                </p>
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => setReviewOpen(true)}
                >
                  <Star className="h-3.5 w-3.5 inline mr-1.5" aria-hidden="true" />
                  Leave verified review
                </Button>
              </div>
            ) : (
              <form
                onSubmit={handleReviewSubmit}
                className="rounded-2xl border border-[#1D3B2F]/14 bg-[#F3ECE1]/50 p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[14px] font-semibold text-[#1D3B2F]">
                    Rate your care at {clinicName}
                  </span>
                  <div className="flex items-center gap-1">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setRating(n)}
                        aria-label={`${n} out of 5 stars`}
                        className="p-1 cursor-pointer text-[#C4693F]"
                      >
                        <Star
                          className={`h-5 w-5 ${n <= rating ? "fill-current" : "opacity-30"}`}
                          aria-hidden="true"
                        />
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  rows={2}
                  maxLength={500}
                  placeholder="How clear was the consultation, care team, and follow-up?"
                  className="w-full rounded-xl border border-[#1D3B2F]/20 bg-[#FFFDF8] p-3 text-[14px] text-[#1D3B2F] focus:outline-none focus:border-[#1D3B2F]"
                />
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="md"
                    onClick={() => setReviewOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" size="md">
                    Publish verified review
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}
      </Card>
    </motion.div>
  );
}
