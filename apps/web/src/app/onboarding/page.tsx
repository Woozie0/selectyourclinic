"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  FileText,
  Globe,
  MapPin,
  Mic,
  Play,
  ShieldCheck,
  Square,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { DentalAngle } from "@syc/shared-types";
import { AppShell } from "@/components/AppShell";
import { BlurredPriceReveal } from "@/components/BlurredPriceReveal";
import { PhoneCountryInput, isValidE164 } from "@/components/PhoneCountryInput";
import {
  Badge,
  Button,
  Card,
  ClinicLogo,
  StepProgress,
  useToast,
} from "@/design-system";
import {
  ChatCameraModal,
  type UploadedChatPhoto,
} from "@/features/dental-camera/ChatCameraModal";
import {
  DENTAL_CAPTURE_STEPS,
  getDentalAngleLabel,
} from "@/features/dental-camera/protocol";
import { ApiError, apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { useVoiceGuidance } from "@/lib/use-voice-guidance";

type TreatmentIntent =
  | "IMPLANTS"
  | "VENEERS_CROWNS"
  | "FULL_SMILE"
  | "NOT_SURE_YET";

interface DiscoveredMatch {
  id: string;
  clinicId: string;
  clinicSlug: string;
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
  languagesSpoken?: string[];
  aftercarePolicy?: string;
  indicativeRange: {
    pricingLocked: boolean;
    stayDaysMin: number;
    stayDaysMax: number;
    visitsCount: number;
    remoteAftercareIncluded: boolean;
  } | null;
}

const TREATMENT_OPTIONS: Array<{
  value: TreatmentIntent;
  title: string;
  subtitle: string;
}> = [
  {
    value: "IMPLANTS",
    title: "Dental implants",
    subtitle: "Replace missing teeth with long-term stability",
  },
  {
    value: "VENEERS_CROWNS",
    title: "Veneers or crowns",
    subtitle: "Change tooth shape, alignment, or colour",
  },
  {
    value: "FULL_SMILE",
    title: "A full new smile",
    subtitle: "Several restorative or cosmetic treatments together",
  },
  {
    value: "NOT_SURE_YET",
    title: "I'm not sure what I need",
    subtitle: "Help me choose based on an assessment",
  },
];

const PRIORITY_OPTIONS = [
  { id: "TRANSPARENT_PRICING", label: "Clear pricing with no surprises" },
  { id: "REMOTE_AFTERCARE", label: "Remote check-ups once back home" },
  { id: "LANGUAGE_MATCH", label: "Team speaking my preferred language" },
  { id: "SHORT_STAY", label: "Shortest travel stay possible" },
];

const BUDGET_OPTIONS = [
  { label: "Up to €3,500", value: 3500 },
  { label: "Up to €5,500", value: 5500 },
  { label: "Up to €8,000", value: 8000 },
  { label: "Flexible — show all verified options", value: null },
];

const TIMELINE_OPTIONS = [
  { id: "NEXT_MONTH", label: "Within the next month" },
  { id: "WITHIN_3_MONTHS", label: "Within 2–3 months" },
  { id: "EXPLORING", label: "Just exploring for now" },
];

const MATCHING_STAGES = [
  "Reviewing your dental goals and case notes…",
  "Evaluating audited clinic specialties and aftercare…",
  "Selecting your highest-fit verified clinic match…",
];

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function OnboardingPage() {
  return (
    <AppShell>
      <Suspense
        fallback={
          <div className="mx-auto max-w-2xl px-4 py-12 text-center text-[#3F594E]">
            Loading consultation intake…
          </div>
        }
      >
        <CaseFirstMatchingFlow />
      </Suspense>
    </AppShell>
  );
}

function CaseFirstMatchingFlow() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isAuthenticated, registerPatient } = useAuth();
  const { pushToast } = useToast();

  // Phase: intake (Steps 1-4) -> matching (2.5s animation) -> reveal (Recommended Clinic)
  const [phase, setPhase] = useState<"intake" | "matching" | "reveal">("intake");
  const [matchingStageIdx, setMatchingStageIdx] = useState(0);

  const initialIntentParam = searchParams.get("intent") as TreatmentIntent | null;
  const validInitialIntent: TreatmentIntent =
    initialIntentParam &&
    TREATMENT_OPTIONS.some((o) => o.value === initialIntentParam)
      ? initialIntentParam
      : "IMPLANTS";

  const [step, setStep] = useState(1);
  const [intent, setIntent] = useState<TreatmentIntent>(validInitialIntent);
  const [priorities, setPriorities] = useState<string[]>(["TRANSPARENT_PRICING"]);
  const [budgetEurMax, setBudgetEurMax] = useState<number | null>(5500);
  const [timeline, setTimeline] = useState("WITHIN_3_MONTHS");
  const [preferredLocale, setPreferredLocale] = useState<
    "en" | "fr" | "de" | "tr"
  >("en");
  const voice = useVoiceGuidance(preferredLocale);

  // Case Intake (Step 4): 6 dental photos + short text OR voice note
  const [uploadedPhotos, setUploadedPhotos] = useState<
    Array<{ fileId: string; angle: DentalAngle }>
  >([]);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [caseInputMode, setCaseInputMode] = useState<"text" | "voice">("text");
  const [caseDescription, setCaseDescription] = useState("");

  // Voice note state (100% browser MediaRecorder, graceful fallback if unavailable)
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [voiceAudioUrl, setVoiceAudioUrl] = useState<string | null>(null);
  const [voiceDurationSec, setVoiceDurationSec] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);

  // Quick phone-first account fields if guest reaches Step 4
  const [quickFirst, setQuickFirst] = useState("");
  const [quickLast, setQuickLast] = useState("");
  const [quickPhone, setQuickPhone] = useState("");
  const [quickCountry, setQuickCountry] = useState("GB");
  const [quickPassword, setQuickPassword] = useState("");
  const [quickError, setQuickError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [approving, setApproving] = useState(false);

  // Reveal state
  const [matchedClinics, setMatchedClinics] = useState<DiscoveredMatch[]>([]);
  const [revealIdx, setRevealIdx] = useState(0);
  const [guideRecommended, setGuideRecommended] = useState(false);

  // Pre-load already uploaded dental photos if authenticated
  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;
    apiRequest<{
      items: Array<{ id: string; dentalAngle: DentalAngle }>;
    }>("/api/v1/patients/me/medical-files")
      .then((res) => {
        if (!active) return;
        setUploadedPhotos(
          res.items.map((f) => ({ fileId: f.id, angle: f.dentalAngle })),
        );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isAuthenticated]);

  // Cleanup voice recorder on unmount
  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore
        }
      }
      if (voiceAudioUrl) {
        URL.revokeObjectURL(voiceAudioUrl);
      }
    };
  }, [voiceAudioUrl]);

  // Rotate matching stage copy during the 2.5s matching animation
  useEffect(() => {
    if (phase !== "matching") return;
    setMatchingStageIdx(0);
    const t1 = window.setTimeout(() => setMatchingStageIdx(1), 850);
    const t2 = window.setTimeout(() => setMatchingStageIdx(2), 1700);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [phase]);

  // Voice guidance prompts for Case Intake (Step 4) and Match Reveal
  useEffect(() => {
    if (phase === "intake" && step === 4) {
      voice.speak(
        "Welcome to your private case intake. You can capture your six dental photos and describe your concern by text or voice note.",
      );
    }
  }, [phase, step, voice]);

  const revealedClinicName = matchedClinics[revealIdx]?.clinicName ?? null;
  useEffect(() => {
    if (phase === "reveal" && revealedClinicName) {
      voice.speak(
        `Based on your case, we've matched you with ${revealedClinicName}.`,
      );
    }
  }, [phase, revealedClinicName, voice]);

  function togglePriority(id: string) {
    setPriorities((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id],
    );
  }

  async function startVoiceRecording() {
    setVoiceError(null);
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setVoiceError(
        "Voice recording is not supported on this browser. Please type a short note instead.",
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      voiceChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) voiceChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        for (const t of stream.getTracks()) t.stop();
        const blob = new Blob(voiceChunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        if (voiceAudioUrl) URL.revokeObjectURL(voiceAudioUrl);
        setVoiceAudioUrl(URL.createObjectURL(blob));
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordSeconds(0);
      setVoiceDurationSec(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => {
          const next = s + 1;
          setVoiceDurationSec(next);
          if (next >= 90) {
            stopVoiceRecording();
          }
          return next;
        });
      }, 1000);
    } catch {
      setVoiceError(
        "Microphone access was blocked. Allow microphone permission or switch to Write a note.",
      );
    }
  }

  function stopVoiceRecording() {
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    setRecording(false);
  }

  function clearVoiceRecording() {
    if (voiceAudioUrl) URL.revokeObjectURL(voiceAudioUrl);
    setVoiceAudioUrl(null);
    setVoiceDurationSec(0);
    setRecordSeconds(0);
  }

  async function handleOpenCameraFromIntake() {
    voice.unlock();
    if (!isAuthenticated) {
      setQuickError(
        "Create your free access below first so your 6 dental photos are encrypted under your personal key.",
      );
      return;
    }
    setCameraOpen(true);
  }

  async function handleSubmitCaseAndMatch(e?: React.FormEvent) {
    e?.preventDefault();
    voice.unlock();
    setQuickError(null);
    if (recording) stopVoiceRecording();

    if (!isAuthenticated) {
      if (quickFirst.trim().length < 2 || quickLast.trim().length < 2) {
        setQuickError("Enter your first and last name (at least 2 characters).");
        return;
      }
      if (!isValidE164(quickPhone)) {
        setQuickError("Enter a valid international phone number.");
        return;
      }
      if (quickPassword.length < 6) {
        setQuickError("Choose a password of at least 6 characters.");
        return;
      }
    }

    setSubmitting(true);
    try {
      if (!isAuthenticated) {
        await registerPatient({
          firstName: quickFirst.trim(),
          lastName: quickLast.trim(),
          phone: quickPhone,
          password: quickPassword,
          preferredLocale,
          countryCode: quickCountry,
          ageConfirmed18Plus: true,
          privacyConsentAccepted: true,
          marketingOptIn: false,
        });
      }

      // Transition immediately into the 2.5s engaging matching animation while API computes match
      setPhase("matching");
      const startedAt = Date.now();

      const qual = await apiRequest<{ id: string }>(
        "/api/v1/patients/me/qualifications",
        {
          method: "POST",
          body: {
            schemaVersion: 1,
            step1TreatmentIntent: intent,
            step2Priorities:
              priorities.length > 0 ? priorities : ["TRANSPARENT_PRICING"],
            step3BudgetEurMax: budgetEurMax,
            step3PreferredTimeline: timeline,
            step4Availability: {
              preferredLocale,
              hasCaseNote: Boolean(caseDescription.trim()),
              hasVoiceNote: Boolean(voiceAudioUrl),
              voiceDurationSec,
              photosCount: uploadedPhotos.length,
            },
          },
        },
      );

      // Save the patient's case description / voice-note summary into their encrypted consultant thread (non-blocking)
      const summaryLines: string[] = [];
      const intentLabel =
        TREATMENT_OPTIONS.find((t) => t.value === intent)?.title ?? intent;
      summaryLines.push(`Case intake — Goal: ${intentLabel}`);
      if (caseDescription.trim()) {
        summaryLines.push(`Patient note: ${caseDescription.trim()}`);
      }
      if (voiceAudioUrl) {
        summaryLines.push(
          `Voice note recorded (${formatDuration(voiceDurationSec)}).`,
        );
      }
      if (uploadedPhotos.length > 0) {
        summaryLines.push(
          `Dental photos uploaded: ${uploadedPhotos.length} angle(s).`,
        );
      }
      if (caseDescription.trim() || voiceAudioUrl) {
        await apiRequest("/api/v1/consultant-chat/messages", {
          method: "POST",
          body: { body: summaryLines.join("\n") },
        }).catch(() => {});
      }

      const disc = await apiRequest<{
        guideRecommended: boolean;
        items: DiscoveredMatch[];
      }>("/api/v1/matches/discover", {
        method: "POST",
        body: { qualificationId: qual.id },
      });

      // Ensure the smooth matching animation lasts ~2.4 seconds so it feels intentional, never jarring
      const elapsed = Date.now() - startedAt;
      if (elapsed < 2400) {
        await new Promise((r) => setTimeout(r, 2400 - elapsed));
      }

      setGuideRecommended(Boolean(disc.guideRecommended));
      setMatchedClinics(disc.items);
      setRevealIdx(0);
      setPhase("reveal");
    } catch (err) {
      setPhase("intake");
      if (err instanceof ApiError) {
        pushToast(err.detail, "error");
      } else {
        pushToast("Could not analyze your case right now. Please retry.", "error");
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleApproveMatch(clinic: DiscoveredMatch) {
    setApproving(true);
    try {
      await apiRequest(`/api/v1/matches/${clinic.id}/action`, {
        method: "POST",
        body: { action: "MATCHED" },
      });
      pushToast(
        `Match approved with ${clinic.clinicName}. Your consultation workspace is ready.`,
        "success",
      );
      router.push(`/matches/${clinic.id}`);
    } catch (err) {
      pushToast(
        err instanceof ApiError
          ? err.detail
          : "Could not approve match right now.",
        "error",
      );
    } finally {
      setApproving(false);
    }
  }

  // =========================================================================
  // PHASE 2: MATCHING ANIMATION (2–3 SECONDS)
  // =========================================================================
  if (phase === "matching") {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 md:py-24">
        <Card
          surface="warm-white"
          className="p-8 md:p-12 text-center space-y-7 border border-[#1D3B2F]/14"
        >
          <div className="relative mx-auto flex h-24 w-24 items-center justify-center">
            <motion.div
              animate={{ rotate: 360 }}
              transition={{ duration: 2.2, repeat: Infinity, ease: "linear" }}
              className="absolute inset-0 rounded-full border-2 border-[#1D3B2F]/12 border-t-[#C4693F]"
            />
            <motion.div
              animate={{ scale: [1, 1.12, 1] }}
              transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
              className="flex h-14 w-14 items-center justify-center rounded-full bg-[#1D3B2F] text-[#F3ECE1]"
            >
              <span className="font-editorial-italic text-[26px] text-[#E89A73] leading-none">
                y
              </span>
            </motion.div>
          </div>

          <div className="space-y-2">
            <h1 className="text-[24px] md:text-[28px] font-semibold text-[#1D3B2F] leading-tight">
              Analyzing your case &amp; finding{" "}
              <span className="font-editorial-italic text-[#C4693F]">your</span>{" "}
              best clinic match…
            </h1>
            <p className="text-[15px] text-[#3F594E]">
              {MATCHING_STAGES[matchingStageIdx]}
            </p>
          </div>

          <div className="mx-auto max-w-xs h-1.5 w-full rounded-full bg-[#1D3B2F]/10 overflow-hidden">
            <motion.div
              initial={{ width: "12%" }}
              animate={{ width: "96%" }}
              transition={{ duration: 2.3, ease: "easeInOut" }}
              className="h-full rounded-full bg-[#C4693F]"
            />
          </div>

          <p className="text-[12.5px] text-[#3F594E]">
            Your identity remains protected behind your anonymous case number.
          </p>
        </Card>
      </div>
    );
  }

  // =========================================================================
  // PHASE 3: CLINIC MATCH REVEAL (ONLY APPROVE -> TREATMENT PLAN & PRICING)
  // =========================================================================
  if (phase === "reveal") {
    const activeMatch = matchedClinics[revealIdx] ?? null;

    if (!activeMatch) {
      return (
        <div className="mx-auto max-w-xl px-4 py-12">
          <Card surface="warm-white" className="p-7 text-center space-y-4">
            <h1 className="text-[24px] font-semibold text-[#1D3B2F]">
              Your case has been saved
            </h1>
            <p className="text-[15px] text-[#3F594E]">
              Explore our verified clinics or talk directly with your dental
              consultant to review your options.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <Link href="/discover">
                <Button size="lg">Explore clinics</Button>
              </Link>
              <Link href="/consultant-chat">
                <Button variant="secondary" size="lg">
                  Open Consultant Chat
                </Button>
              </Link>
            </div>
          </Card>
        </div>
      );
    }

    return (
      <div className="mx-auto max-w-3xl px-4 py-8 md:py-12 space-y-6">
        <div className="space-y-2 text-center md:text-left">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 rounded-full bg-[#DDE6DB] px-3.5 py-1 text-[12.5px] font-semibold text-[#1D3B2F]">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              Tailored match · {activeMatch.suitabilityScore}% case fit
            </div>
            {voice.supported && (
              <button
                type="button"
                onClick={() =>
                  voice.toggle(
                    `Based on your case, we've matched you with ${activeMatch.clinicName}.`,
                  )
                }
                aria-label={
                  voice.enabled ? "Mute voice guidance" : "Enable voice guidance"
                }
                title={voice.enabled ? "Voice guidance on" : "Voice guidance off"}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#1D3B2F]/18 bg-[#FFFDF8] text-[#1D3B2F] hover:bg-[#F3ECE1] transition cursor-pointer"
              >
                {voice.enabled ? (
                  <Volume2 className="h-4 w-4 text-[#C4693F]" aria-hidden="true" />
                ) : (
                  <VolumeX className="h-4 w-4 text-[#3F594E]" aria-hidden="true" />
                )}
              </button>
            )}
          </div>
          <h1 className="text-[28px] md:text-[36px] font-semibold leading-tight text-[#1D3B2F]">
            Based on your case, we&apos;ve matched{" "}
            <span className="font-editorial-italic text-[#C4693F]">you</span>{" "}
            with {activeMatch.clinicName}
            <span className="text-[#C4693F]">.</span>
          </h1>
        </div>

        <Card surface="warm-white" bestFitBadge className="p-6 md:p-8 space-y-6">
          {/* Clinic Identity Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#1D3B2F]/12 pb-5">
            <div className="flex items-center gap-4">
              <ClinicLogo
                logoUrl={activeMatch.logoUrl}
                logoSurfaceTone={activeMatch.logoSurfaceTone}
                clinicName={activeMatch.clinicName}
                size="md"
              />
              <div>
                <h2 className="text-[22px] font-semibold text-[#1D3B2F]">
                  {activeMatch.clinicName}
                </h2>
                <p className="inline-flex items-center gap-1.5 text-[14px] text-[#3F594E]">
                  <MapPin className="h-4 w-4 text-[#C4693F]" aria-hidden="true" />
                  {activeMatch.district}, {activeMatch.city}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Badge tone="verified">Verified Partner</Badge>
              {activeMatch.indicativeRange?.remoteAftercareIncluded && (
                <Badge tone="aftercare">Remote Aftercare</Badge>
              )}
            </div>
          </div>

          {/* Why this clinic was matched to your case */}
          <div className="space-y-3">
            <h3 className="text-[16px] font-semibold text-[#1D3B2F]">
              Why {activeMatch.clinicName} fits your case
            </h3>
            <ul className="space-y-2">
              {activeMatch.fitReasons.map((reason, idx) => (
                <li
                  key={`${reason.code}-${idx}`}
                  className="flex items-start gap-2.5 text-[15px] text-[#3F594E]"
                >
                  <Check
                    className="h-4 w-4 shrink-0 mt-1 text-[#1D3B2F]"
                    aria-hidden="true"
                  />
                  <span>{reason.label}</span>
                </li>
              ))}
            </ul>
            {activeMatch.indicativeRange && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2">
                <div className="rounded-xl bg-[#F3ECE1]/70 p-3">
                  <p className="text-[11px] uppercase tracking-wider text-[#3F594E] font-semibold">
                    Typical stay
                  </p>
                  <p className="text-[15px] font-semibold text-[#1D3B2F] mt-0.5">
                    {activeMatch.indicativeRange.stayDaysMin}–
                    {activeMatch.indicativeRange.stayDaysMax} days
                  </p>
                </div>
                <div className="rounded-xl bg-[#F3ECE1]/70 p-3">
                  <p className="text-[11px] uppercase tracking-wider text-[#3F594E] font-semibold">
                    Clinic visits
                  </p>
                  <p className="text-[15px] font-semibold text-[#1D3B2F] mt-0.5">
                    {activeMatch.indicativeRange.visitsCount} visit
                    {activeMatch.indicativeRange.visitsCount > 1 ? "s" : ""}
                  </p>
                </div>
                {activeMatch.languagesSpoken &&
                  activeMatch.languagesSpoken.length > 0 && (
                    <div className="rounded-xl bg-[#F3ECE1]/70 p-3 col-span-2 sm:col-span-1">
                      <p className="text-[11px] uppercase tracking-wider text-[#3F594E] font-semibold">
                        Languages
                      </p>
                      <p className="text-[15px] font-semibold text-[#1D3B2F] mt-0.5">
                        {activeMatch.languagesSpoken
                          .map((l) => l.toUpperCase())
                          .join(", ")}
                      </p>
                    </div>
                  )}
              </div>
            )}
          </div>

          {/* Short Clinic Introduction Card / Video Placeholder (ready for approved clinic footage) */}
          <div className="rounded-2xl overflow-hidden border border-[#1D3B2F]/14 bg-[#1D3B2F] text-[#F3ECE1]">
            <div className="relative p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1.5 max-w-md">
                <p className="text-[11px] font-semibold uppercase tracking-widest text-[#E89A73]">
                  Clinic Introduction
                </p>
                <h4 className="text-[18px] font-semibold text-[#F3ECE1]">
                  Meet the clinical team at {activeMatch.clinicName}
                </h4>
                <p className="text-[13.5px] text-[#F3ECE1]/80 leading-relaxed">
                  {activeMatch.aftercarePolicy ||
                    "Audited hygiene standards, multilingual patient coordinators, and structured post-treatment remote follow-up."}
                </p>
              </div>
              <div className="flex items-center gap-3 rounded-2xl border border-[#F3ECE1]/20 bg-[#0D1A14]/45 px-4 py-3 shrink-0">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#C4693F] text-[#FFFDF8]">
                  <Play className="h-4 w-4 ml-0.5" aria-hidden="true" />
                </div>
                <div className="text-left">
                  <p className="text-[13px] font-semibold text-[#F3ECE1]">
                    Clinic walkthrough
                  </p>
                  <p className="text-[11.5px] text-[#F3ECE1]/70">
                    Verified footage preview
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Blurred pricing reminder (unlocked ONLY after match approval & consultation) */}
          <BlurredPriceReveal
            variant="compact"
            matchState="DISCOVERED"
            caption="Personalized treatment plan & pricing unlock after you approve this match and complete your consultation"
          />

          {/* Explicit Anonymity Reassurance Notice */}
          <div className="flex items-start gap-2.5 rounded-2xl border border-[#1D3B2F]/14 bg-[#F3ECE1]/80 px-4 py-3.5 text-[13.5px] leading-relaxed text-[#1D3B2F]">
            <ShieldCheck
              className="h-4 w-4 shrink-0 mt-0.5 text-[#1D3B2F]"
              aria-hidden="true"
            />
            <p>
              We do not share your name, email, or personal details with any
              clinic until you approve the match and choose that clinic. Until
              then, clinics only see your case number.
            </p>
          </div>

          {/* Primary Approve Match CTA + Secondary Options */}
          <div className="flex flex-col sm:flex-row gap-3 pt-1">
            <Button
              size="lg"
              fullWidth
              loading={approving}
              onClick={() => void handleApproveMatch(activeMatch)}
            >
              Approve match &amp; continue
            </Button>
            {matchedClinics.length > 1 && (
              <Button
                variant="secondary"
                size="lg"
                disabled={approving}
                onClick={() =>
                  setRevealIdx((i) => (i + 1) % matchedClinics.length)
                }
              >
                See next match ({revealIdx + 1}/{matchedClinics.length})
              </Button>
            )}
          </div>

          {guideRecommended && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-2xl bg-[#DDE6DB]/65 p-4 text-[14px] text-[#1D3B2F]">
              <span>
                Want a second opinion before approving? Speak free with a
                dedicated dental consultant.
              </span>
              <Link
                href="/consultant-chat"
                className="font-semibold text-[#A4522C] underline underline-offset-4 shrink-0"
              >
                Open Consultant Chat
              </Link>
            </div>
          )}
        </Card>
      </div>
    );
  }

  // =========================================================================
  // PHASE 1: CONSULTATION INTAKE (4 SIMPLE OPTIONS + CASE PHOTOS & NOTE/VOICE)
  // =========================================================================
  return (
    <div className="mx-auto max-w-2xl px-4 py-8 md:py-12 space-y-7">
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex-1">
            <StepProgress currentStep={step} totalSteps={4} />
          </div>
          {voice.supported && (
            <button
              type="button"
              onClick={() =>
                voice.toggle(
                  step === 4
                    ? "Voice guidance enabled. You can capture your six dental photos and describe your concern by text or voice note."
                    : "Voice guidance enabled.",
                )
              }
              aria-label={
                voice.enabled ? "Mute voice guidance" : "Enable voice guidance"
              }
              title={voice.enabled ? "Voice guidance on" : "Voice guidance off"}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#1D3B2F]/18 bg-[#FFFDF8] text-[#1D3B2F] hover:bg-[#F3ECE1] transition cursor-pointer"
            >
              {voice.enabled ? (
                <Volume2 className="h-4 w-4 text-[#C4693F]" aria-hidden="true" />
              ) : (
                <VolumeX className="h-4 w-4 text-[#3F594E]" aria-hidden="true" />
              )}
            </button>
          )}
        </div>
        <h1 className="text-[28px] md:text-[36px] font-semibold leading-[1.15] text-[#1D3B2F]">
          {step === 1 && (
            <>
              Tell us what matters to{" "}
              <span className="font-editorial-italic text-[#C4693F]">you</span>
              <span className="text-[#C4693F]">.</span>
            </>
          )}
          {step === 2 && (
            <>
              What matters most for{" "}
              <span className="font-editorial-italic text-[#C4693F]">your</span>{" "}
              care<span className="text-[#C4693F]">.</span>
            </>
          )}
          {step === 3 && (
            <>
              Budget &amp; timing that suit{" "}
              <span className="font-editorial-italic text-[#C4693F]">you</span>
              <span className="text-[#C4693F]">.</span>
            </>
          )}
          {step === 4 && (
            <>
              Share your case
            </>
          )}
        </h1>
        {step === 2 && (
          <p className="text-[14.5px] text-[#3F594E]">
            Choose any that apply.
          </p>
        )}
        {step === 4 && (
          <p className="text-[14.5px] text-[#3F594E]">
            Clinics only see your case number. Your account details stay private
            in your encrypted vault.
          </p>
        )}
      </div>

      {/* Step 1: 4 Simple Consultation Options (Preserved intact) */}
      {step === 1 && (
        <div className="space-y-3" role="radiogroup" aria-label="Treatment type">
          {TREATMENT_OPTIONS.map((opt) => {
            const selected = intent === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setIntent(opt.value)}
                className={[
                  "w-full text-left rounded-2xl p-5 bg-[#FFFDF8] flex items-center gap-4 transition-colors cursor-pointer",
                  selected
                    ? "border-2 border-[#1D3B2F]"
                    : "border border-[#1D3B2F]/16 hover:border-[#1D3B2F]/45",
                ].join(" ")}
              >
                <span
                  className={[
                    "h-6 w-6 rounded-full border-2 flex items-center justify-center shrink-0",
                    selected ? "border-[#1D3B2F]" : "border-[#1D3B2F]/45",
                  ].join(" ")}
                >
                  {selected && (
                    <span className="h-3 w-3 rounded-full bg-[#C4693F]" />
                  )}
                </span>
                <div className="flex-1">
                  <p className="text-[17px] font-semibold text-[#1D3B2F]">
                    {opt.title}
                  </p>
                  <p className="text-[14.5px] text-[#3F594E]">{opt.subtitle}</p>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Step 2: Priorities */}
      {step === 2 && (
        <div className="space-y-3" role="group" aria-label="Care priorities">
          {PRIORITY_OPTIONS.map((opt) => {
            const checked = priorities.includes(opt.id);
            return (
              <button
                key={opt.id}
                type="button"
                role="checkbox"
                aria-checked={checked}
                onClick={() => togglePriority(opt.id)}
                className={[
                  "w-full text-left rounded-2xl p-5 bg-[#FFFDF8] flex items-center gap-4 transition-colors cursor-pointer",
                  checked
                    ? "border-2 border-[#1D3B2F]"
                    : "border border-[#1D3B2F]/16 hover:border-[#1D3B2F]/45",
                ].join(" ")}
              >
                <span
                  className={[
                    "h-5 w-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors",
                    checked
                      ? "border-[#1D3B2F] bg-[#1D3B2F] text-[#F3ECE1]"
                      : "border-[#1D3B2F]/40 bg-transparent",
                  ].join(" ")}
                >
                  {checked && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                </span>
                <span className="flex-1 text-[16.5px] font-semibold text-[#1D3B2F]">
                  {opt.label}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Step 3: Budget & Travel Window */}
      {step === 3 && (
        <div className="space-y-6">
          <div className="space-y-2.5">
            <p className="text-[16px] font-semibold text-[#1D3B2F]">
              Indicative budget range
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" role="radiogroup" aria-label="Indicative budget range">
              {BUDGET_OPTIONS.map((b) => {
                const selected = budgetEurMax === b.value;
                return (
                  <button
                    key={b.label}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setBudgetEurMax(b.value)}
                    className={[
                      "rounded-2xl p-4 text-left bg-[#FFFDF8] flex items-center gap-3.5 transition-colors cursor-pointer",
                      selected
                        ? "border-2 border-[#1D3B2F]"
                        : "border border-[#1D3B2F]/16 hover:border-[#1D3B2F]/45",
                    ].join(" ")}
                  >
                    <span
                      className={[
                        "h-5 w-5 rounded-full border-2 flex items-center justify-center shrink-0",
                        selected ? "border-[#1D3B2F]" : "border-[#1D3B2F]/40",
                      ].join(" ")}
                    >
                      {selected && (
                        <span className="h-2.5 w-2.5 rounded-full bg-[#C4693F]" />
                      )}
                    </span>
                    <span className="block text-[15.5px] font-semibold text-[#1D3B2F]">
                      {b.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2.5">
            <p className="text-[16px] font-semibold text-[#1D3B2F]">
              Preferred travel window
            </p>
            <div className="space-y-2.5" role="radiogroup" aria-label="Preferred travel window">
              {TIMELINE_OPTIONS.map((t) => {
                const selected = timeline === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setTimeline(t.id)}
                    className={[
                      "w-full rounded-2xl p-4 text-left bg-[#FFFDF8] flex items-center gap-3.5 transition-colors cursor-pointer",
                      selected
                        ? "border-2 border-[#1D3B2F]"
                        : "border border-[#1D3B2F]/16 hover:border-[#1D3B2F]/45",
                    ].join(" ")}
                  >
                    <span
                      className={[
                        "h-5 w-5 rounded-full border-2 flex items-center justify-center shrink-0",
                        selected ? "border-[#1D3B2F]" : "border-[#1D3B2F]/40",
                      ].join(" ")}
                    >
                      {selected && (
                        <span className="h-2.5 w-2.5 rounded-full bg-[#C4693F]" />
                      )}
                    </span>
                    <span className="text-[15.5px] font-semibold text-[#1D3B2F]">
                      {t.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Step 4: Case Intake FIRST (6 Dental Photos + Short Text OR Voice Note) */}
      {step === 4 && (
        <form onSubmit={handleSubmitCaseAndMatch} noValidate className="space-y-5">
          {/* 1. Guided 6 Dental Photos */}
          <Card surface="warm-white" className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[16px] font-semibold text-[#1D3B2F]">
                  1. Your 6 dental photos
                </h2>
                <p className="text-[13.5px] text-[#3F594E]">
                  Front camera guided overlay · EXIF/GPS stripped &amp; encrypted
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => void handleOpenCameraFromIntake()}
              >
                <Camera className="h-4 w-4 inline mr-1.5" aria-hidden="true" />
                {uploadedPhotos.length > 0 ? "Add / retake photos" : "Capture photos"}
              </Button>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 pt-1">
              {DENTAL_CAPTURE_STEPS.map((s) => {
                const done = uploadedPhotos.some((p) => p.angle === s.angle);
                return (
                  <div key={s.angle} className="space-y-1.5">
                    <div
                      className={[
                        "h-1.5 w-full rounded-full transition-colors",
                        done ? "bg-[#1D3B2F]" : "bg-[#1D3B2F]/14",
                      ].join(" ")}
                    />
                    <p
                      className={[
                        "text-[11.5px] leading-tight truncate",
                        done
                          ? "font-semibold text-[#1D3B2F]"
                          : "text-[#3F594E]",
                      ].join(" ")}
                    >
                      {s.shortLabel}
                    </p>
                  </div>
                );
              })}
            </div>
          </Card>

          {/* 2. Short Text Description OR Voice Note */}
          <Card surface="warm-white" className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[16px] font-semibold text-[#1D3B2F]">
                  2. Explain your dental concern
                </h2>
                <p className="text-[13.5px] text-[#3F594E]">
                  Write a short note or record a quick voice explanation
                </p>
              </div>
              <div className="inline-flex rounded-full bg-[#F3ECE1] p-1 border border-[#1D3B2F]/12">
                <button
                  type="button"
                  onClick={() => setCaseInputMode("text")}
                  className={[
                    "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition cursor-pointer",
                    caseInputMode === "text"
                      ? "bg-[#1D3B2F] text-[#F3ECE1]"
                      : "text-[#3F594E] hover:text-[#1D3B2F]",
                  ].join(" ")}
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  Write
                </button>
                <button
                  type="button"
                  onClick={() => setCaseInputMode("voice")}
                  className={[
                    "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition cursor-pointer",
                    caseInputMode === "voice"
                      ? "bg-[#1D3B2F] text-[#F3ECE1]"
                      : "text-[#3F594E] hover:text-[#1D3B2F]",
                  ].join(" ")}
                >
                  <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                  Voice note
                </button>
              </div>
            </div>

            {caseInputMode === "text" ? (
              <textarea
                rows={3}
                maxLength={1500}
                value={caseDescription}
                onChange={(e) => setCaseDescription(e.target.value)}
                placeholder="Example: I have two missing upper molars and would like natural-looking implants with minimal stay time…"
                className="w-full rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] p-3.5 text-[15px] text-[#1D3B2F] placeholder:text-[#3F594E]/55 focus:outline-none focus:border-[#1D3B2F]"
              />
            ) : (
              <div className="rounded-xl border border-[#1D3B2F]/14 bg-[#F3ECE1]/50 p-4 space-y-3">
                {voiceError && (
                  <p role="alert" className="text-[13px] text-[#8C2D19]">
                    {voiceError}
                  </p>
                )}

                {!voiceAudioUrl ? (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 text-[14px] text-[#1D3B2F]">
                      <span
                        className={`h-2.5 w-2.5 rounded-full ${
                          recording ? "bg-[#C4693F] animate-pulse" : "bg-[#1D3B2F]/35"
                        }`}
                      />
                      <span>
                        {recording
                          ? `Recording… ${formatDuration(recordSeconds)}`
                          : "Tap to record up to 90 seconds"}
                      </span>
                    </div>
                    {recording ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="md"
                        onClick={stopVoiceRecording}
                      >
                        <Square className="h-3.5 w-3.5 inline mr-1.5" />
                        Stop
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="md"
                        onClick={() => void startVoiceRecording()}
                      >
                        <Mic className="h-4 w-4 inline mr-1.5" />
                        Start recording
                      </Button>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <audio
                      src={voiceAudioUrl}
                      controls
                      className="flex-1 h-10"
                    />
                    <button
                      type="button"
                      onClick={clearVoiceRecording}
                      className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#8C2D19] hover:underline cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Re-record
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
              <label
                htmlFor="onb-locale"
                className="inline-flex items-center gap-2 text-[14px] font-semibold text-[#1D3B2F]"
              >
                <Globe className="h-4 w-4 text-[#C4693F]" aria-hidden="true" />
                Preferred care language
              </label>
              <div className="relative inline-flex items-center">
                <select
                  id="onb-locale"
                  value={preferredLocale}
                  onChange={(e) =>
                    setPreferredLocale(
                      e.target.value as "en" | "fr" | "de" | "tr",
                    )
                  }
                  className="appearance-none h-11 rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] pl-3.5 pr-9 text-[14px] font-medium text-[#1D3B2F] focus:outline-none focus:border-[#1D3B2F] cursor-pointer"
                >
                  <option value="en">English</option>
                  <option value="fr">French</option>
                  <option value="de">German</option>
                  <option value="tr">Turkish</option>
                </select>
                <ChevronDown
                  className="pointer-events-none absolute right-3 h-4 w-4 text-[#3F594E]"
                  aria-hidden="true"
                />
              </div>
            </div>
          </Card>

          {/* Guest Quick Signup if not authenticated yet */}
          {!isAuthenticated && (
            <Card surface="soft-sage" className="p-5 space-y-4">
              <div className="space-y-1">
                <h2 className="text-[17px] font-semibold text-[#1D3B2F]">
                  Create your free encrypted case access (15 seconds)
                </h2>
                <p className="text-[13.5px] text-[#3F594E]">
                  100% free, no email required — or{" "}
                  <Link
                    href="/login?next=/onboarding"
                    className="font-semibold text-[#A4522C] underline"
                  >
                    sign in
                  </Link>
                  .
                </p>
              </div>

              {quickError && (
                <p role="alert" className="text-[13px] font-medium text-[#8C2D19]">
                  {quickError}
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  name="firstName"
                  autoComplete="given-name"
                  placeholder="First name"
                  value={quickFirst}
                  onChange={(e) => {
                    setQuickFirst(e.target.value);
                    setQuickError(null);
                  }}
                  className="min-h-[46px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-3.5 text-[15px]"
                />
                <input
                  type="text"
                  name="lastName"
                  autoComplete="family-name"
                  placeholder="Last name"
                  value={quickLast}
                  onChange={(e) => {
                    setQuickLast(e.target.value);
                    setQuickError(null);
                  }}
                  className="min-h-[46px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-3.5 text-[15px]"
                />
              </div>
              <PhoneCountryInput
                id="onb-quick-phone"
                value={quickPhone}
                onChange={(val) => {
                  setQuickPhone(val);
                  setQuickError(null);
                }}
                onCountryChange={setQuickCountry}
                defaultCountryCode="GB"
              />
              <input
                type="password"
                name="password"
                autoComplete="new-password"
                placeholder="Password (6 characters minimum)"
                value={quickPassword}
                onChange={(e) => {
                  setQuickPassword(e.target.value);
                  setQuickError(null);
                }}
                className="w-full min-h-[46px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-3.5 text-[15px]"
              />
            </Card>
          )}

          {/* Privacy Reassurance Notice */}
          <div className="flex items-start gap-2.5 rounded-2xl border border-[#1D3B2F]/12 bg-[#FFFDF8] px-4 py-3 text-[13px] leading-relaxed text-[#3F594E]">
            <ShieldCheck
              className="h-4 w-4 shrink-0 mt-0.5 text-[#1D3B2F]"
              aria-hidden="true"
            />
            <p>
              We do not share your name, email, or personal details with any
              clinic until you approve the match and choose that clinic. Until
              then, clinics only see your case number.
            </p>
          </div>

          <div className="flex items-center gap-3 pt-1">
            <Button
              type="button"
              variant="secondary"
              size="lg"
              className="shrink-0 whitespace-nowrap"
              onClick={() => setStep(3)}
            >
              <ArrowLeft className="h-4 w-4 inline mr-1.5" aria-hidden="true" />
              Back
            </Button>
            <Button type="submit" fullWidth size="lg" loading={submitting}>
              Analyze my case &amp; find my match
            </Button>
          </div>
        </form>
      )}

      {/* Navigation footer for Steps 1–3 */}
      {step < 4 && (
        <div className="flex items-center gap-3 pt-2">
          {step > 1 && (
            <Button
              variant="secondary"
              size="lg"
              className="shrink-0 whitespace-nowrap"
              onClick={() => setStep((s) => s - 1)}
            >
              Back
            </Button>
          )}
          <Button
            fullWidth
            size="lg"
            onClick={() => {
              voice.unlock();
              setStep((s) => s + 1);
            }}
          >
            Continue
          </Button>
        </div>
      )}

      {/* Embedded 6-Angle Dental Camera Modal */}
      <ChatCameraModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        shareWithConsultant
        onPhotosUploaded={(photos: UploadedChatPhoto[]) => {
          setUploadedPhotos((prev) => {
            const next = [...prev];
            for (const p of photos) {
              const idx = next.findIndex((x) => x.angle === p.angle);
              if (idx >= 0) {
                next[idx] = { fileId: p.fileId, angle: p.angle };
              } else {
                next.push({ fileId: p.fileId, angle: p.angle });
              }
            }
            return next;
          });
          pushToast(
            `${photos.length} dental photo${photos.length > 1 ? "s" : ""} encrypted & saved to your case.`,
            "success",
          );
        }}
      />
    </div>
  );
}
