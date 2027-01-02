"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
  Info,
  Lock,
  MapPin,
  RotateCcw,
  ShieldCheck,
  X,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { BlurredPriceReveal } from "@/components/BlurredPriceReveal";
import { PatientAuthForm } from "@/components/PatientAuthForm";
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  ClinicLogo,
  EmptyState,
  Modal,
  Skeleton,
  useToast,
} from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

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
  pricingLocked: boolean;
  languagesSpoken?: string[];
  aftercarePolicy?: string;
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

interface PublicCatalogClinic {
  id: string;
  slug: string;
  name: string;
  city: string;
  district: string;
  languagesSpoken: string[];
  aftercarePolicy: string;
  logoUrl: string | null;
  logoSurfaceTone: "LIGHT" | "DARK";
  pricingLocked: boolean;
  treatments: Array<{
    treatmentName: string;
    stayDaysMin: number;
    stayDaysMax: number;
    visitsCount: number;
    remoteAftercareIncluded: boolean;
    priceConfirmedByClinicDisclaimer: string;
  }>;
}

function mapPublicClinicToCard(c: PublicCatalogClinic): MatchItem {
  const primary = c.treatments[0] ?? null;
  const reasons: Array<{ code: string; label: string }> = [];
  if (primary) {
    reasons.push({
      code: "TREATMENT",
      label: `Verified protocol · ${primary.treatmentName}`,
    });
    if (primary.remoteAftercareIncluded) {
      reasons.push({
        code: "REMOTE_AFTERCARE",
        label: "Remote post-op aftercare included",
      });
    }
  }
  if (c.languagesSpoken.length > 0) {
    reasons.push({
      code: "LANGUAGES",
      label: `Multilingual team (${c.languagesSpoken.map((l) => l.toUpperCase()).join(", ")})`,
    });
  }
  return {
    id: `guest-${c.id}`,
    clinicId: c.id,
    clinicSlug: c.slug,
    clinicName: c.name,
    logoUrl: c.logoUrl,
    logoSurfaceTone: c.logoSurfaceTone,
    city: c.city,
    district: c.district,
    suitabilityScore: 90,
    visibilityBoostApplied: false,
    isFeaturedPartner: false,
    fitReasons: reasons.slice(0, 3),
    state: "DISCOVERED",
    pricingLocked: true,
    languagesSpoken: c.languagesSpoken,
    aftercarePolicy: c.aftercarePolicy,
    indicativeRange: primary
      ? {
          pricingLocked: true,
          stayDaysMin: primary.stayDaysMin,
          stayDaysMax: primary.stayDaysMax,
          visitsCount: primary.visitsCount,
          remoteAftercareIncluded: primary.remoteAftercareIncluded,
          priceConfirmedByClinicDisclaimer:
            primary.priceConfirmedByClinicDisclaimer,
        }
      : null,
  };
}

function ClinicDossierPanel({ clinic }: { clinic: MatchItem }) {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="verified">Verified clinic</Badge>
        {clinic.isFeaturedPartner && (
          <Badge tone="featured">Featured partner</Badge>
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
      </div>

      {/* Pricing Lock Banner (zero prices shown before official Match) */}
      <BlurredPriceReveal
        variant="compact"
        caption="Revealed after your consultation"
      />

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
          {clinic.aftercarePolicy && (
            <p className="col-span-2 text-[13px] text-[#3F594E] pt-1 border-t border-[#1D3B2F]/10">
              {clinic.aftercarePolicy}
            </p>
          )}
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-[#A4522C]">
              <span className="h-2.5 w-2.5 rounded-full bg-[#C4693F] shrink-0" />
              Best fit · {clinic.suitabilityScore}%
            </span>
            <BlurredPriceReveal
              variant="compact"
              caption="Revealed after consultation"
              className="flex-1 min-w-[200px]"
            />
          </div>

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
            <p className="text-[16px] text-[#1D3B2F]">
              {clinic.indicativeRange.stayDaysMin}–
              {clinic.indicativeRange.stayDaysMax} days ·{" "}
              {clinic.indicativeRange.visitsCount} visits
              {clinic.indicativeRange.remoteAftercareIncluded
                ? " · Remote aftercare included"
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
            className="lg:hidden inline-flex items-center gap-1.5 text-[15px] font-semibold text-[#A4522C] underline underline-offset-4 pt-1 cursor-pointer"
          >
            <Info className="h-4 w-4" aria-hidden="true" />
            View full clinic profile
          </button>
        </div>
      </Card>
    </motion.div>
  );
}

function DiscoverWorkspace() {
  const router = useRouter();
  const { isAuthenticated, isHydrating, user } = useAuth();
  const { pushToast } = useToast();

  const [items, setItems] = useState<MatchItem[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [loading, setLoading] = useState(true);
  const [guideRecommended, setGuideRecommended] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [history, setHistory] = useState<MatchItem[]>([]);

  // Triggered ONLY when an anonymous visitor clicks Match or Save
  const [pendingGuestIntent, setPendingGuestIntent] = useState<{
    clinic: MatchItem;
    action: "SAVED" | "MATCHED";
  } | null>(null);

  const loadPublicFallbackDeck = useCallback(async () => {
    const res = await apiRequest<{ items: PublicCatalogClinic[] }>(
      "/api/v1/clinics/",
      { auth: false, retryOnUnauthorized: false },
    );
    setItems(res.items.map(mapPublicClinicToCard));
    setActiveIdx(0);
    setGuideRecommended(false);
  }, []);

  const loadMatches = useCallback(async () => {
    if (isHydrating) return;
    setLoading(true);
    try {
      if (isAuthenticated && user?.role === "PATIENT") {
        const quals = await apiRequest<{ items: Array<{ id: string }> }>(
          "/api/v1/patients/me/qualifications",
        );
        if (quals.items.length === 0) {
          await loadPublicFallbackDeck();
          return;
        }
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
        return;
      }

      // Guest exploration: 100% open, zero login wall!
      await loadPublicFallbackDeck();
    } catch {
      pushToast("Unable to load clinics right now.", "error");
    } finally {
      setLoading(false);
    }
  }, [isHydrating, isAuthenticated, user?.role, loadPublicFallbackDeck, pushToast]);

  useEffect(() => {
    void loadMatches();
  }, [loadMatches]);

  const currentClinic = items[activeIdx] ?? null;

  const executeMatchActionForClinicId = useCallback(
    async (clinicId: string, clinicName: string, action: "SAVED" | "MATCHED") => {
      // Ensure qualification exists cleanly (zero 404 network errors) before /matches/discover
      const quals = await apiRequest<{ items: Array<{ id: string }> }>(
        "/api/v1/patients/me/qualifications",
      );
      if (quals.items.length === 0) {
        await apiRequest("/api/v1/patients/me/qualifications", {
          method: "POST",
          body: {
            step1TreatmentIntent: "NOT_SURE_YET",
            step2Priorities: ["TRANSPARENT_PRICING", "REMOTE_AFTERCARE"],
            step3BudgetEurMax: null,
            step3PreferredTimeline: "EXPLORING",
          },
        });
      }

      const discoverRes = await apiRequest<{ items: MatchItem[] }>(
        "/api/v1/matches/discover",
        { method: "POST", body: { limit: 50 } },
      );

      const targetMatch = discoverRes.items.find(
        (m) => m.clinicId === clinicId,
      );
      if (!targetMatch) {
        throw new Error("Clinic not found in your selection.");
      }

      await apiRequest(`/api/v1/matches/${targetMatch.id}/action`, {
        method: "POST",
        body: { action },
      });

      if (action === "MATCHED") {
        pushToast(
          `Matched with ${clinicName} — pricing is now unlocked.`,
          "success",
        );
        router.push(`/matches/${targetMatch.id}`);
      } else {
        pushToast(`${clinicName} saved to your shortlist.`, "success");
        await loadMatches();
      }
    },
    [pushToast, router, loadMatches],
  );

  const handleAction = useCallback(
    async (action: "PASSED" | "SAVED" | "MATCHED") => {
      if (!currentClinic || busyAction) return;

      // Guest browsing: PASS advances locally with zero interruption; MATCH/SAVE opens smooth quick auth modal
      if (!isAuthenticated || user?.role !== "PATIENT") {
        if (action === "PASSED") {
          setHistory((prev) => [...prev, currentClinic]);
          setItems((prev) =>
            prev.filter((item) => item.id !== currentClinic.id),
          );
          setSheetOpen(false);
          return;
        }
        setSheetOpen(false);
        setPendingGuestIntent({ clinic: currentClinic, action });
        return;
      }

      setBusyAction(true);
      try {
        if (currentClinic.id.startsWith("guest-")) {
          if (action === "PASSED") {
            setHistory((prev) => [...prev, currentClinic]);
            setItems((prev) =>
              prev.filter((item) => item.id !== currentClinic.id),
            );
            setSheetOpen(false);
            return;
          }
          await executeMatchActionForClinicId(
            currentClinic.clinicId,
            currentClinic.clinicName,
            action,
          );
          return;
        }

        await apiRequest(`/api/v1/matches/${currentClinic.id}/action`, {
          method: "POST",
          body: { action },
        });
        setHistory((prev) => [...prev, currentClinic]);
        setItems((prev) => prev.filter((item) => item.id !== currentClinic.id));
        setSheetOpen(false);
        if (action === "MATCHED") {
          pushToast(
            `Matched with ${currentClinic.clinicName} — pricing is unlocked in My Matches.`,
            "success",
          );
        } else if (action === "SAVED") {
          pushToast(`${currentClinic.clinicName} saved.`, "info");
        }
      } catch (err) {
        pushToast(
          err instanceof ApiError
            ? err.detail
            : "Unable to save this action.",
          "error",
        );
      } finally {
        setBusyAction(false);
      }
    },
    [
      currentClinic,
      busyAction,
      isAuthenticated,
      user?.role,
      executeMatchActionForClinicId,
      pushToast,
    ],
  );

  const handleUndo = useCallback(async () => {
    const last = history[history.length - 1];
    if (!last || busyAction) return;

    if (!isAuthenticated || last.id.startsWith("guest-")) {
      setHistory((prev) => prev.slice(0, -1));
      setItems((prev) => [last, ...prev]);
      setActiveIdx(0);
      return;
    }

    setBusyAction(true);
    try {
      await apiRequest(`/api/v1/matches/${last.id}/action`, {
        method: "POST",
        body: { action: "SAVED" },
      });
      setHistory((prev) => prev.slice(0, -1));
      setItems((prev) => [last, ...prev]);
      setActiveIdx(0);
      pushToast(`${last.clinicName} restored.`, "info");
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.detail : "Unable to undo.",
        "error",
      );
    } finally {
      setBusyAction(false);
    }
  }, [history, busyAction, isAuthenticated, pushToast]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        pendingGuestIntent ||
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
  }, [handleAction, items.length, pendingGuestIntent]);

  if (loading) {
    return (
      <div className="mx-auto max-w-[1280px] px-4 md:px-8 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8">
        <Skeleton className="h-[420px] lg:col-span-6" />
        <Skeleton className="h-[420px] lg:col-span-6" />
      </div>
    );
  }

  if (!currentClinic) {
    return (
      <div className="mx-auto max-w-xl px-4 py-12">
        <EmptyState
          icon={<Check className="h-6 w-6" />}
          title="You have browsed all verified clinics"
          description="Open your matches to view unlocked pricing, or reload the catalog to keep exploring."
          action={
            <div className="flex flex-col sm:flex-row gap-3">
              <Button size="lg" onClick={() => void loadMatches()}>
                Reload catalog
              </Button>
              <Link href="/matches">
                <Button variant="secondary" size="lg">
                  View my matches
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
            Explore{" "}
            <span className="font-editorial-italic text-[#C4693F]">your</span>{" "}
            verified clinics<span className="text-[#C4693F]">.</span>
          </h1>
          <p className="text-[15px] text-[#3F594E]">
            {items.length} clinic{items.length > 1 ? "s" : ""} to explore ·
            Browse freely, pricing unlocks after match
          </p>
        </div>

        <div className="flex items-center gap-2">
          {guideRecommended && (
            <Link href="/guide">
              <Button variant="secondary" size="md">
                Talk to a Patient Guide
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

      {/* Dual-Layout Split Stage */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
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
              aria-label="Pass this clinic"
              className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap px-3 sm:px-5"
            >
              <X className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />
              <span>Pass</span>
            </Button>
            <Button
              variant="secondary"
              size="lg"
              disabled={busyAction}
              onClick={() => void handleAction("SAVED")}
              aria-label="Save this clinic"
              className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap px-3 sm:px-5"
            >
              <Bookmark className="h-4 w-4 shrink-0" />
              <span>Save</span>
            </Button>
            <Button
              variant="primary"
              size="lg"
              disabled={busyAction}
              onClick={() => void handleAction("MATCHED")}
              aria-label="Match and unlock pricing"
              className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap px-3 sm:px-5"
            >
              <Check className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />
              <span>Match</span>
            </Button>
          </div>

          <p className="hidden lg:block text-[13px] text-[#3F594E] text-center">
            Keyboard shortcuts:{" "}
            <kbd className="px-1.5 py-0.5 rounded bg-[#FFFDF8] border border-[#1D3B2F]/20">
              ←
            </kbd>{" "}
            Pass ·{" "}
            <kbd className="px-1.5 py-0.5 rounded bg-[#FFFDF8] border border-[#1D3B2F]/20">
              S
            </kbd>{" "}
            Save ·{" "}
            <kbd className="px-1.5 py-0.5 rounded bg-[#FFFDF8] border border-[#1D3B2F]/20">
              →
            </kbd>{" "}
            Match &amp; unlock pricing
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

      {/* Phone-First Quick Auth Modal triggered ONLY when guest clicks Match or Save */}
      <Modal
        open={Boolean(pendingGuestIntent)}
        onClose={() => setPendingGuestIntent(null)}
        title={
          pendingGuestIntent?.action === "MATCHED"
            ? `Match with ${pendingGuestIntent.clinic.clinicName}`
            : `Save ${pendingGuestIntent?.clinic.clinicName ?? "this clinic"}`
        }
      >
        <div className="space-y-4">
          <p className="text-[15px] leading-relaxed text-[#3F594E]">
            Your selection is ready — create your access in 15 seconds to match
            and unlock pricing.
          </p>

          <PatientAuthForm
            initialMode="register"
            allowModeSwitch
            submitRegisterLabel={
              pendingGuestIntent?.action === "MATCHED"
                ? "Create access & unlock pricing"
                : "Create access & save"
            }
            submitLoginLabel="Sign in & continue"
            onSuccess={async () => {
              if (!pendingGuestIntent) return;
              const intent = pendingGuestIntent;
              setPendingGuestIntent(null);
              try {
                await executeMatchActionForClinicId(
                  intent.clinic.clinicId,
                  intent.clinic.clinicName,
                  intent.action,
                );
              } catch (err) {
                pushToast(
                  err instanceof ApiError
                    ? err.detail
                    : "Unable to complete match right now.",
                  "error",
                );
              }
            }}
          />
        </div>
      </Modal>
    </div>
  );
}

export default function DiscoverPage() {
  return (
    <AppShell>
      <DiscoverWorkspace />
    </AppShell>
  );
}
