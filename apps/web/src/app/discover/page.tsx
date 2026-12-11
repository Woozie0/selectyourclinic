"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "framer-motion";
import {
  Bookmark,
  Check,
  CheckCircle2,
  Compass,
  Info,
  MapPin,
  RotateCcw,
  X,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { ConciergeWorkspace } from "@/components/ConciergeWorkspace";
import { RequirePatientAuth } from "@/components/RequirePatientAuth";
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  ClinicLogo,
  EmptyState,
  Skeleton,
  useToast,
} from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";

interface MatchItem {
  id: string;
  clinicId: string;
  clinicSlug: string;
  clinicName: string;
  logoUrl: string | null;
  logoSurfaceTone: "LIGHT" | "DARK";
  city: string;
  district: string;
  suitabilityScore: number;
  visibilityBoostApplied: boolean;
  isFeaturedPartner: boolean;
  fitReasons: Array<{ code: string; label: string }>;
  state: string;
  indicativeRange: {
    priceMinEur: number;
    priceMaxEur: number;
    stayDaysMin: number;
    stayDaysMax: number;
    visitsCount: number;
    remoteAftercareIncluded: boolean;
    priceConfirmedByClinicDisclaimer: string;
  } | null;
}

function ClinicDossierPanel({ clinic }: { clinic: MatchItem }) {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="verified">Verified clinic</Badge>
        {clinic.isFeaturedPartner && (
          <Badge tone="featured">Featured Partner</Badge>
        )}
        {clinic.indicativeRange?.remoteAftercareIncluded && (
          <Badge tone="aftercare">Remote aftercare</Badge>
        )}
      </div>

      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <ClinicLogo
            logoUrl={clinic.logoUrl}
            logoSurfaceTone={clinic.logoSurfaceTone}
            clinicName={clinic.clinicName}
            size="md"
          />
          <div className="min-w-0">
            <h2 className="text-[22px] md:text-[26px] font-semibold leading-tight text-[#1D3B2F]">
              {clinic.clinicName}
            </h2>
            <p className="text-[15px] text-[#3F594E] flex items-center gap-1.5 mt-1">
              <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {clinic.district}, {clinic.city}
              </span>
            </p>
          </div>
        </div>

        {clinic.indicativeRange && (
          <div className="text-right shrink-0">
            <span className="block text-[12px] text-[#3F594E]">
              indicative from
            </span>
            <span className="tabular-price text-[28px] font-extrabold text-[#1D3B2F]">
              €{clinic.indicativeRange.priceMinEur.toLocaleString("en-US")}
            </span>
            <span className="block text-[13px] text-[#3F594E] tabular-price">
              up to €{clinic.indicativeRange.priceMaxEur.toLocaleString("en-US")}
            </span>
          </div>
        )}
      </div>

      {clinic.indicativeRange && (
        <div className="rounded-2xl bg-[#F3ECE1] p-4 grid grid-cols-2 gap-3 text-[15px]">
          <div>
            <span className="block text-[13px] text-[#3F594E]">
              Estimated stay
            </span>
            <strong className="text-[#1D3B2F]">
              {clinic.indicativeRange.stayDaysMin}–
              {clinic.indicativeRange.stayDaysMax} days
            </strong>
          </div>
          <div>
            <span className="block text-[13px] text-[#3F594E]">
              Clinic visits
            </span>
            <strong className="text-[#1D3B2F]">
              {clinic.indicativeRange.visitsCount} visits
            </strong>
          </div>
          <p className="col-span-2 text-[13px] text-[#3F594E] pt-1 border-t border-[#1D3B2F]/10">
            Final price confirmed directly by clinic.
          </p>
        </div>
      )}

      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-[16px] font-semibold text-[#1D3B2F]">
            Why it fits what you told us
          </h3>
          <span className="text-[14px] font-bold text-[#A4522C] tabular-price">
            {clinic.suitabilityScore}% match
          </span>
        </div>
        <ul className="space-y-2">
          {clinic.fitReasons.map((reason) => (
            <li
              key={reason.code}
              className="flex items-start gap-2.5 text-[15px] text-[#1D3B2F]"
            >
              <CheckCircle2
                className="h-4 w-4 text-[#C4693F] shrink-0 mt-1"
                aria-hidden="true"
              />
              <span>{reason.label}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function SwipeableDeckCard({
  clinic,
  onSwipeAction,
  onOpenSheet,
}: {
  clinic: MatchItem;
  onSwipeAction: (action: "PASSED" | "SAVED" | "MATCHED") => void;
  onOpenSheet: () => void;
}) {
  const prefersReduced = useReducedMotion();
  const x = useMotionValue(0);
  const rotate = useTransform(x, [-220, 0, 220], [-8, 0, 8]);
  const passOpacity = useTransform(x, [-140, -40, 0], [1, 0.3, 0]);
  const matchOpacity = useTransform(x, [0, 40, 140], [0, 0.3, 1]);

  return (
    <motion.div
      key={clinic.id}
      style={{ x, rotate: prefersReduced ? 0 : rotate }}
      drag="x"
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={0.65}
      onDragEnd={(_e, info) => {
        if (info.offset.x > 110) {
          onSwipeAction("MATCHED");
        } else if (info.offset.x < -110) {
          onSwipeAction("PASSED");
        }
      }}
      whileTap={{ cursor: "grabbing" }}
      className="relative cursor-grab select-none touch-pan-y"
    >
      <Card
        surface="warm-white"
        bestFitBadge
        className="p-6 md:p-8 min-h-[370px] flex flex-col justify-between gap-6 shadow-sm"
      >
        {/* Swipe Visual Indicators */}
        <motion.span
          style={{ opacity: matchOpacity }}
          className="pointer-events-none absolute top-5 left-5 rounded-full bg-[#1D3B2F] px-3 py-1 text-[13px] font-bold text-[#F3ECE1]"
        >
          MATCH
        </motion.span>
        <motion.span
          style={{ opacity: passOpacity }}
          className="pointer-events-none absolute top-5 right-5 rounded-full bg-[#8C2D19] px-3 py-1 text-[13px] font-bold text-[#FFFDF8]"
        >
          PASS
        </motion.span>

        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-[#A4522C]">
              <span className="h-2.5 w-2.5 rounded-full bg-[#C4693F] shrink-0" />
              Best fit for your answers · {clinic.suitabilityScore}%
            </span>
            {clinic.isFeaturedPartner && (
              <Badge tone="featured">Featured Partner</Badge>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              <ClinicLogo
                logoUrl={clinic.logoUrl}
                logoSurfaceTone={clinic.logoSurfaceTone}
                clinicName={clinic.clinicName}
                size="md"
              />
              <div className="min-w-0">
                <h2 className="text-[22px] md:text-[26px] font-semibold leading-tight text-[#1D3B2F]">
                  {clinic.clinicName}
                </h2>
                <p className="text-[15px] text-[#3F594E] mt-0.5">
                  {clinic.district}, {clinic.city}
                </p>
              </div>
            </div>
            {clinic.indicativeRange && (
              <div className="text-left sm:text-right shrink-0">
                <span className="block text-[12px] text-[#3F594E]">from</span>
                <span className="tabular-price text-[30px] font-extrabold text-[#1D3B2F]">
                  €{clinic.indicativeRange.priceMinEur.toLocaleString("en-US")}
                </span>
              </div>
            )}
          </div>

          {clinic.indicativeRange && (
            <p className="text-[16px] text-[#1D3B2F]">
              {clinic.indicativeRange.stayDaysMin}–
              {clinic.indicativeRange.stayDaysMax} days ·{" "}
              {clinic.indicativeRange.visitsCount} visits
              {clinic.indicativeRange.remoteAftercareIncluded
                ? " · Remote check-ups at home"
                : ""}
            </p>
          )}
        </div>

        <div className="space-y-3 pt-4 border-t border-[#1D3B2F]/12">
          <ul className="space-y-1.5">
            {clinic.fitReasons.slice(0, 3).map((r) => (
              <li
                key={r.code}
                className="flex items-start gap-2 text-[15px] text-[#3F594E]"
              >
                <CheckCircle2
                  className="h-4 w-4 text-[#1D3B2F] shrink-0 mt-1"
                  aria-hidden="true"
                />
                <span>{r.label}</span>
              </li>
            ))}
          </ul>

          <button
            type="button"
            onClick={onOpenSheet}
            className="md:hidden inline-flex items-center gap-1.5 text-[15px] font-semibold text-[#A4522C] underline underline-offset-4 pt-1 cursor-pointer"
          >
            <Info className="h-4 w-4" aria-hidden="true" />
            View full transparent dossier
          </button>
        </div>
      </Card>
    </motion.div>
  );
}

function DiscoverWorkspace() {
  const { pushToast } = useToast();
  const [items, setItems] = useState<MatchItem[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [loading, setLoading] = useState(true);
  const [needsQuiz, setNeedsQuiz] = useState(false);
  const [guideRecommended, setGuideRecommended] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [history, setHistory] = useState<MatchItem[]>([]);

  const loadMatches = useCallback(async () => {
    setLoading(true);
    setNeedsQuiz(false);
    try {
      const res = await apiRequest<{
        guideRecommended: boolean;
        items: MatchItem[];
      }>("/api/v1/matches/discover", {
        method: "POST",
        body: { limit: 20 },
      });
      const deck = res.items.filter(
        (m) => m.state === "DISCOVERED" || m.state === "SAVED",
      );
      setItems(deck);
      setActiveIdx(0);
      setGuideRecommended(res.guideRecommended);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNeedsQuiz(true);
      } else {
        pushToast("Unable to load your clinic matches.", "error");
      }
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadMatches();
  }, [loadMatches]);

  const currentClinic = items[activeIdx] ?? null;

  const handleAction = useCallback(
    async (action: "PASSED" | "SAVED" | "MATCHED") => {
      if (!currentClinic || busyAction) return;
      setBusyAction(true);
      try {
        await apiRequest(`/api/v1/matches/${currentClinic.id}/action`, {
          method: "POST",
          body: { action },
        });
        setHistory((prev) => [...prev, currentClinic]);
        setItems((prev) => prev.filter((item) => item.id !== currentClinic.id));
        setSheetOpen(false);
        if (action === "MATCHED") {
          pushToast(
            `Matched with ${currentClinic.clinicName}. You can now message them.`,
            "success",
          );
        } else if (action === "SAVED") {
          pushToast(`Saved ${currentClinic.clinicName} to compare.`, "info");
        }
      } catch (err) {
        pushToast(
          err instanceof ApiError ? err.detail : "Action could not be saved.",
          "error",
        );
      } finally {
        setBusyAction(false);
      }
    },
    [currentClinic, busyAction, pushToast],
  );

  const handleUndo = useCallback(async () => {
    const last = history[history.length - 1];
    if (!last || busyAction) return;
    setBusyAction(true);
    try {
      await apiRequest(`/api/v1/matches/${last.id}/action`, {
        method: "POST",
        body: { action: "SAVED" },
      });
      setHistory((prev) => prev.slice(0, -1));
      setItems((prev) => [last, ...prev]);
      setActiveIdx(0);
      pushToast(`Restored ${last.clinicName}.`, "info");
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.detail : "Cannot undo this transition.",
        "error",
      );
    } finally {
      setBusyAction(false);
    }
  }, [history, busyAction, pushToast]);

  // Desktop keyboard shortcuts: Left=Pass, Right=Match, S=Save, Up/Down=Browse
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        void handleAction("PASSED");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        void handleAction("MATCHED");
      } else if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleAction("SAVED");
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIdx((i) => Math.max(0, i - 1));
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIdx((i) => Math.min(items.length - 1, i + 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleAction, items.length]);

  if (loading) {
    return (
      <div className="mx-auto max-w-[1280px] px-4 md:px-8 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8">
        <Skeleton className="h-[420px] lg:col-span-6" />
        <Skeleton className="h-[420px] lg:col-span-6" />
      </div>
    );
  }

  if (needsQuiz) {
    return (
      <div className="mx-auto max-w-[1280px] px-4 md:px-8 py-8 space-y-8">
        <ConciergeWorkspace />
      </div>
    );
  }

  if (!currentClinic) {
    return (
      <div className="mx-auto max-w-xl px-4 py-12">
        <EmptyState
          icon={<Check className="h-6 w-6" />}
          title="You have reviewed all current matches"
          description="Compare your saved clinics side by side, message your matched clinics, or update your qualification preferences."
          action={
            <div className="flex flex-col sm:flex-row gap-3">
              <Link href="/matches">
                <Button size="lg">Go to My Matches</Button>
              </Link>
              <Link href="/onboarding">
                <Button variant="secondary" size="lg">
                  Retake qualification
                </Button>
              </Link>
            </div>
          }
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1280px] px-4 md:px-8 py-6 md:py-10 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] md:text-[34px] font-semibold leading-tight text-[#1D3B2F]">
            Get{" "}
            <span className="font-editorial-italic text-[#C4693F]">your</span>{" "}
            personal match<span className="text-[#C4693F]">.</span>
          </h1>
          <p className="text-[15px] text-[#3F594E]">
            {items.length} clinic{items.length > 1 ? "s" : ""} remaining · Drag
            card or use buttons
          </p>
        </div>

        <div className="flex items-center gap-2">
          {guideRecommended && (
            <Link href="/guide">
              <Button variant="secondary" size="md">
                Ask a Patient Guide
              </Button>
            </Link>
          )}
          {history.length > 0 && (
            <Button
              variant="ghost"
              size="md"
              onClick={handleUndo}
              disabled={busyAction}
            >
              <RotateCcw className="h-4 w-4 inline mr-1.5" />
              Undo
            </Button>
          )}
        </div>
      </div>

      {/* Dual-Layout Split Stage */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Swipeable Card + Action Bar */}
        <div className="lg:col-span-6 space-y-5">
          <SwipeableDeckCard
            clinic={currentClinic}
            onSwipeAction={handleAction}
            onOpenSheet={() => setSheetOpen(true)}
          />

          <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
            <Button
              variant="secondary"
              size="lg"
              disabled={busyAction}
              onClick={() => void handleAction("PASSED")}
              aria-label="Pass clinic"
              className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap px-3 sm:px-6"
            >
              <X className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />
              <span>Pass</span>
            </Button>
            <Button
              variant="secondary"
              size="lg"
              disabled={busyAction}
              onClick={() => void handleAction("SAVED")}
              aria-label="Save clinic to compare"
              className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap px-3 sm:px-6"
            >
              <Bookmark className="h-4 w-4 shrink-0" />
              <span>Save</span>
            </Button>
            <Button
              variant="primary"
              size="lg"
              disabled={busyAction}
              onClick={() => void handleAction("MATCHED")}
              aria-label="Match with clinic"
              className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap px-3 sm:px-6"
            >
              <Check className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />
              <span>Match</span>
            </Button>
          </div>

          <p className="hidden lg:block text-[13px] text-[#3F594E] text-center">
            Keyboard shortcuts: <kbd className="px-1.5 py-0.5 rounded bg-[#FFFDF8] border border-[#1D3B2F]/20">←</kbd> Pass ·{" "}
            <kbd className="px-1.5 py-0.5 rounded bg-[#FFFDF8] border border-[#1D3B2F]/20">S</kbd> Save ·{" "}
            <kbd className="px-1.5 py-0.5 rounded bg-[#FFFDF8] border border-[#1D3B2F]/20">→</kbd> Match
          </p>
        </div>

        {/* Right (Desktop Split-Stage): Live Transparent Dossier */}
        <div className="hidden lg:block lg:col-span-6">
          <Card surface="warm-white" className="p-7">
            <ClinicDossierPanel clinic={currentClinic} />
          </Card>
        </div>
      </div>

      {/* Mobile BottomSheet Full Dossier */}
      <BottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={currentClinic.clinicName}
      >
        <ClinicDossierPanel clinic={currentClinic} />
      </BottomSheet>
    </div>
  );
}

export default function DiscoverPage() {
  return (
    <AppShell>
      <RequirePatientAuth
        heading="Sign in to view your clinic matches"
        description="Your matches are generated privately from your answers and remain 100% free."
      >
        <DiscoverWorkspace />
      </RequirePatientAuth>
    </AppShell>
  );
}
