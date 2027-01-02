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
  ArrowRight,
  Bookmark,
  Check,
  CheckCircle2,
  Compass,
  FolderLock,
  Info,
  Layers,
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

const HOW_IT_WORKS_STEPS = [
  {
    number: "01",
    title: "Share your case anonymously",
    description:
      "Select your treatment goal, capture up to 6 guided dental photos, and add a short text or voice note. Your name and contact details stay hidden behind a case number.",
  },
  {
    number: "02",
    title: "Get a tailored clinic match",
    description:
      "We evaluate your case against audited partner clinics based on clinical specialty, language support, travel stay length, and remote aftercare — never pay-to-win rankings.",
  },
  {
    number: "03",
    title: "Approve & receive your plan",
    description:
      "Review why a clinic fits your case. Only after you approve the match and complete your consultation do your personalized treatment plan and pricing unlock.",
  },
] as const;

const TRUST_HIGHLIGHTS = [
  {
    icon: ShieldCheck,
    title: "Case-number anonymity",
    description:
      "Clinics only see your anonymous case reference until you explicitly approve the match and choose that clinic.",
  },
  {
    icon: FolderLock,
    title: "KVKK / GDPR encrypted Vault",
    description:
      "Your dental photos, X-rays, and notes are encrypted with your personal key (AES-256-GCM) with EXIF/GPS metadata stripped automatically.",
  },
  {
    icon: CheckCircle2,
    title: "Audited partner clinics",
    description:
      "Every partner clinic is verified for international accreditations, transparent clinical protocols, and structured remote post-op aftercare.",
  },
] as const;

const FEATURED_CATEGORIES = [
  {
    intent: "IMPLANTS",
    title: "Dental implants",
    subtitle: "Single tooth, bridges, or All-on-4 / All-on-6 stability",
    stay: "3–6 days typical stay",
  },
  {
    intent: "VENEERS_CROWNS",
    title: "Veneers & crowns",
    subtitle: "Porcelain veneers, zirconia crowns, and natural shade matching",
    stay: "5–7 days typical stay",
  },
  {
    intent: "FULL_SMILE",
    title: "Full new smile",
    subtitle: "Combined restorative and aesthetic rehabilitation plans",
    stay: "5–8 days typical stay",
  },
  {
    intent: "NOT_SURE_YET",
    title: "Not sure what you need?",
    subtitle: "Start with a diagnostic assessment & free consultant review",
    stay: "Tailored to your case",
  },
] as const;

function DiscoverWorkspace() {
  const router = useRouter();
  const { isAuthenticated, isHydrating, user } = useAuth();
  const { pushToast } = useToast();

  const [viewMode, setViewMode] = useState<"overview" | "deck">("overview");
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
      <div className="mx-auto max-w-[1200px] px-4 md:px-8 py-8 space-y-6">
        <Skeleton className="h-44 w-full rounded-3xl" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Skeleton className="h-36 rounded-2xl" />
          <Skeleton className="h-36 rounded-2xl" />
          <Skeleton className="h-36 rounded-2xl" />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1200px] px-4 md:px-8 py-6 md:py-10 space-y-8">
      {/* Top Bar: Explore Overview vs Interactive Clinic Deck */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] md:text-[36px] font-semibold leading-tight text-[#1D3B2F]">
            Explore{" "}
            <span className="font-editorial-italic text-[#C4693F]">your</span>{" "}
            verified clinics<span className="text-[#C4693F]">.</span>
          </h1>
          <p className="text-[15px] text-[#3F594E]">
            Understand the process, browse vetted partner clinics, and start
            your anonymous case intake when ready.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-full bg-[#FFFDF8] p-1 border border-[#1D3B2F]/14">
            <button
              type="button"
              onClick={() => setViewMode("overview")}
              className={[
                "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition cursor-pointer",
                viewMode === "overview"
                  ? "bg-[#1D3B2F] text-[#F3ECE1]"
                  : "text-[#3F594E] hover:text-[#1D3B2F]",
              ].join(" ")}
            >
              <Compass className="h-3.5 w-3.5" aria-hidden="true" />
              Overview
            </button>
            <button
              type="button"
              onClick={() => setViewMode("deck")}
              className={[
                "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition cursor-pointer",
                viewMode === "deck"
                  ? "bg-[#1D3B2F] text-[#F3ECE1]"
                  : "text-[#3F594E] hover:text-[#1D3B2F]",
              ].join(" ")}
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              Clinic Deck ({items.length})
            </button>
          </div>

          <Link href="/onboarding">
            <Button size="md">
              Start Matching
              <ArrowRight className="h-4 w-4 inline ml-1.5" aria-hidden="true" />
            </Button>
          </Link>
        </div>
      </div>

      {/* Explicit Privacy & Anonymity Reassurance Banner */}
      <div className="flex items-start gap-2.5 rounded-2xl border border-[#1D3B2F]/12 bg-[#FFFDF8] px-4 py-3.5 text-[13.5px] leading-relaxed text-[#3F594E]">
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

      {viewMode === "overview" ? (
        <div className="space-y-10">
          {/* 1. Structured 3-Step Journey */}
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
              <div>
                <p className="text-[12px] font-semibold uppercase tracking-widest text-[#A4522C]">
                  How SelectYourClinic Works
                </p>
                <h2 className="text-[22px] md:text-[26px] font-semibold text-[#1D3B2F]">
                  Case first, tailored match second
                  <span className="text-[#C4693F]">.</span>
                </h2>
              </div>
              <Link
                href="/onboarding"
                className="text-[14px] font-semibold text-[#A4522C] hover:underline"
              >
                Begin 2-minute case intake →
              </Link>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {HOW_IT_WORKS_STEPS.map((s) => (
                <Card
                  key={s.number}
                  surface="warm-white"
                  className="p-6 space-y-3 border border-[#1D3B2F]/12"
                >
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#1D3B2F] text-[12px] font-bold text-[#F3ECE1]">
                    {s.number}
                  </span>
                  <h3 className="text-[18px] font-semibold text-[#1D3B2F]">
                    {s.title}
                  </h3>
                  <p className="text-[14.5px] leading-relaxed text-[#3F594E]">
                    {s.description}
                  </p>
                </Card>
              ))}
            </div>
          </section>

          {/* 2. Trust & Privacy Highlights */}
          <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {TRUST_HIGHLIGHTS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="rounded-2xl border border-[#1D3B2F]/12 bg-[#DDE6DB]/45 p-5 space-y-2.5"
                >
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#1D3B2F] text-[#F3ECE1]">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <h3 className="text-[16px] font-semibold text-[#1D3B2F]">
                    {item.title}
                  </h3>
                  <p className="text-[13.5px] leading-relaxed text-[#3F594E]">
                    {item.description}
                  </p>
                </div>
              );
            })}
          </section>

          {/* 3. Featured Treatment Categories (4 simple consultation options) */}
          <section className="space-y-4">
            <div>
              <p className="text-[12px] font-semibold uppercase tracking-widest text-[#A4522C]">
                Featured Treatments
              </p>
              <h2 className="text-[22px] md:text-[26px] font-semibold text-[#1D3B2F]">
                Choose what you&apos;re looking for
                <span className="text-[#C4693F]">.</span>
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {FEATURED_CATEGORIES.map((cat) => (
                <Link
                  key={cat.intent}
                  href={`/onboarding?intent=${cat.intent}`}
                  className="group rounded-2xl border border-[#1D3B2F]/14 bg-[#FFFDF8] p-5 flex flex-col justify-between gap-4 hover:border-[#1D3B2F] hover:shadow-sm transition"
                >
                  <div className="space-y-1.5">
                    <h3 className="text-[17px] font-semibold text-[#1D3B2F] group-hover:text-[#A4522C] transition-colors">
                      {cat.title}
                    </h3>
                    <p className="text-[13.5px] leading-relaxed text-[#3F594E]">
                      {cat.subtitle}
                    </p>
                  </div>
                  <div className="flex items-center justify-between text-[12.5px] font-semibold text-[#1D3B2F] pt-2 border-t border-[#1D3B2F]/10">
                    <span className="text-[#3F594E] font-medium">{cat.stay}</span>
                    <span className="inline-flex items-center gap-1 text-[#A4522C]">
                      Start
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          </section>

          {/* 4. Verified Partner Clinic Spotlights (Zero Prices Shown Before Consultation) */}
          {items.length > 0 && (
            <section className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                <div>
                  <p className="text-[12px] font-semibold uppercase tracking-widest text-[#A4522C]">
                    Verified Partner Clinics ({items.length})
                  </p>
                  <h2 className="text-[22px] md:text-[26px] font-semibold text-[#1D3B2F]">
                    Audited clinics ready for your case
                    <span className="text-[#C4693F]">.</span>
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setViewMode("deck")}
                  className="text-[14px] font-semibold text-[#A4522C] hover:underline text-left sm:text-right cursor-pointer"
                >
                  Open interactive clinic deck →
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {items.slice(0, 6).map((clinic) => (
                  <Card
                    key={clinic.id}
                    surface="warm-white"
                    className="p-5 flex flex-col justify-between gap-4 border border-[#1D3B2F]/12"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center gap-3">
                        <ClinicLogo
                          logoUrl={clinic.logoUrl}
                          logoSurfaceTone={clinic.logoSurfaceTone}
                          clinicName={clinic.clinicName}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <h3 className="text-[16px] font-semibold text-[#1D3B2F] truncate">
                            {clinic.clinicName}
                          </h3>
                          <p className="inline-flex items-center gap-1 text-[12.5px] text-[#3F594E]">
                            <MapPin
                              className="h-3.5 w-3.5 text-[#C4693F]"
                              aria-hidden="true"
                            />
                            {clinic.district}, {clinic.city}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        <Badge tone="verified">Verified</Badge>
                        {clinic.indicativeRange?.remoteAftercareIncluded && (
                          <Badge tone="aftercare">Remote Aftercare</Badge>
                        )}
                      </div>

                      {clinic.indicativeRange && (
                        <p className="text-[13px] text-[#3F594E]">
                          Typical stay: {clinic.indicativeRange.stayDaysMin}–
                          {clinic.indicativeRange.stayDaysMax} days ·{" "}
                          {clinic.indicativeRange.visitsCount} visit
                          {clinic.indicativeRange.visitsCount > 1 ? "s" : ""}
                        </p>
                      )}
                    </div>

                    <div className="pt-3 border-t border-[#1D3B2F]/10 flex items-center justify-between gap-2 text-[12.5px]">
                      <span className="text-[#3F594E]">
                        Pricing after consultation
                      </span>
                      <Link
                        href="/onboarding"
                        className="font-semibold text-[#A4522C] hover:underline"
                      >
                        Check fit →
                      </Link>
                    </div>
                  </Card>
                ))}
              </div>
            </section>
          )}

          {/* 5. Prominent Closing Start Matching CTA */}
          <Card
            surface="warm-white"
            className="p-7 md:p-9 bg-[#1D3B2F] text-[#F3ECE1] flex flex-col md:flex-row md:items-center justify-between gap-6"
          >
            <div className="space-y-2 max-w-xl">
              <h2 className="text-[24px] md:text-[30px] font-semibold leading-tight text-[#F3ECE1]">
                Ready for{" "}
                <span className="font-editorial-italic text-[#E89A73]">
                  your
                </span>{" "}
                tailored clinic match?
              </h2>
              <p className="text-[15px] text-[#F3ECE1]/82 leading-relaxed">
                Share your dental goals, 6 guided photos, and a short text or
                voice note. 100% free for patients — zero personal details
                shared until you approve a match.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 shrink-0">
              <Link href="/onboarding">
                <Button
                  size="lg"
                  className="bg-[#C4693F] hover:bg-[#A4522C] text-[#FFFDF8]"
                >
                  Start Matching
                  <ArrowRight
                    className="h-4 w-4 inline ml-1.5"
                    aria-hidden="true"
                  />
                </Button>
              </Link>
              <Link href="/consultant-chat">
                <Button
                  variant="secondary"
                  size="lg"
                  className="border-[#F3ECE1]/30 text-[#F3ECE1] bg-transparent hover:bg-[#F3ECE1]/10"
                >
                  Ask a Consultant
                </Button>
              </Link>
            </div>
          </Card>
        </div>
      ) : !currentClinic ? (
        <div className="mx-auto max-w-xl py-8">
          <EmptyState
            icon={<Check className="h-6 w-6" />}
            title="You have browsed all verified clinics"
            description="Open your matches or start a tailored case intake."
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
      ) : (
        /* Dual-Layout Split Stage (Interactive Clinic Deck preserved intact) */
        <div className="space-y-4">
          {history.length > 0 && (
            <div className="flex justify-end">
              <Button
                variant="ghost"
                size="md"
                onClick={handleUndo}
                disabled={busyAction}
              >
                <RotateCcw className="h-4 w-4 inline mr-1.5" />
                Undo
              </Button>
            </div>
          )}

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
                  aria-label="Match with this clinic"
                  className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap px-3 sm:px-5"
                >
                  <Check className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />
                  <span>Match</span>
                </Button>
              </div>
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
      )}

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
