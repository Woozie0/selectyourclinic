"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Bookmark,
  Check,
  CheckCircle2,
  GitCompare,
  Lock,
  MessageCircleHeart,
  MessageSquare,
  RotateCcw,
  Send,
  X,
} from "lucide-react";
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  ClinicLogo,
  Modal,
  useToast,
} from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

export interface ConciergeCriterionPill {
  key:
    | "treatmentIntent"
    | "treatmentQuery"
    | "budgetMaxEur"
    | "maxStayDays"
    | "preferredLanguage"
    | "anxietySensitive"
    | "remoteAftercare";
  label: string;
  value: string;
}

export interface ConciergeClinicCard {
  clinicId: string;
  matchId: string | null;
  matchState: string | null;
  clinicSlug: string;
  clinicName: string;
  city: string;
  district: string;
  logoUrl: string | null;
  logoSurfaceTone: "LIGHT" | "DARK";
  suitabilityScore: number;
  visibilityBoostApplied: boolean;
  isFeaturedPartner: boolean;
  languagesSpoken: string[];
  aftercarePolicy: string;
  accreditations: string[];
  highlights: string[];
  fitReasons: Array<{ code: string; label: string }>;
  indicativeRange: {
    treatmentName: string;
    priceMinEur: number;
    priceMaxEur: number;
    stayDaysMin: number;
    stayDaysMax: number;
    visitsCount: number;
    remoteAftercareIncluded: boolean;
    priceConfirmedByClinicDisclaimer: string;
  } | null;
}

interface ConciergeTurn {
  id: string;
  role: "PATIENT" | "CONCIERGE";
  content: string;
  handoffToGuide: boolean;
  createdAt: string;
}

interface ConciergeApiResponse {
  threadId: string | null;
  reply: string;
  extractedCriteria: Record<string, unknown>;
  criteriaPills: ConciergeCriterionPill[];
  recommendedClinics: ConciergeClinicCard[];
  suggestedFollowUps: string[];
  handoffToGuide: boolean;
  turns?: ConciergeTurn[];
}

const STARTER_PROMPTS = [
  "I'm looking for dental implants under €4,800 with remote aftercare",
  "Je ne sais pas encore quel traitement choisir",
  "Gentle clinic for dental anxiety with a short 4-day stay",
  "Facettes ou couronnes avec équipe francophone",
];

export function ConciergeWorkspace({
  compactHeader = false,
}: {
  compactHeader?: boolean;
}) {
  const router = useRouter();
  const { isAuthenticated, registerPatient, getAccessToken } = useAuth();
  const { pushToast } = useToast();

  const [input, setInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const [turns, setTurns] = useState<ConciergeTurn[]>([]);
  const [criteriaPills, setCriteriaPills] = useState<ConciergeCriterionPill[]>([]);
  const [clinics, setClinics] = useState<ConciergeClinicCard[]>([]);
  const [followUps, setFollowUps] = useState<string[]>([]);
  const [handoffToGuide, setHandoffToGuide] = useState(false);
  const [compareMode, setCompareMode] = useState(false);
  const [detailClinic, setDetailClinic] = useState<ConciergeClinicCard | null>(
    null,
  );
  const [pendingActionKey, setPendingActionKey] = useState<string | null>(null);

  // Minimal 2-field quick signup modal triggered only when guest clicks Save / Match
  const [signupTarget, setSignupTarget] = useState<{
    clinic: ConciergeClinicCard;
    action: "SAVED" | "MATCHED";
  } | null>(null);
  const [signupEmail, setSignupEmail] = useState("");
  const [signupPassword, setSignupPassword] = useState("");
  const [signupError, setSignupError] = useState<string | null>(null);
  const [signupSubmitting, setSignupSubmitting] = useState(false);

  // Load persisted encrypted thread if already authenticated
  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;
    (async () => {
      try {
        const res = await apiRequest<ConciergeApiResponse>(
          "/api/v1/concierge/threads/current",
        );
        if (!active) return;
        if (res.turns && res.turns.length > 0) {
          setTurns(res.turns);
          setCriteriaPills(res.criteriaPills);
          setClinics(res.recommendedClinics);
          setFollowUps(res.suggestedFollowUps);
          setHandoffToGuide(res.handoffToGuide);
        }
      } catch {
        // Ignore gracefully if no thread exists yet
      }
    })();
    return () => {
      active = false;
    };
  }, [isAuthenticated]);

  const sendMessage = useCallback(
    async (rawText: string, resetThread = false) => {
      const text = rawText.trim();
      if (!text || thinking) return;

      const userTurnId = `local-u-${Date.now()}`;
      setTurns((prev) => [
        ...(resetThread ? [] : prev),
        {
          id: userTurnId,
          role: "PATIENT",
          content: text,
          handoffToGuide: false,
          createdAt: new Date().toISOString(),
        },
      ]);
      setInput("");
      setThinking(true);

      try {
        const res = await apiRequest<ConciergeApiResponse>(
          "/api/v1/concierge/message",
          {
            method: "POST",
            auth: Boolean(getAccessToken()),
            retryOnUnauthorized: Boolean(getAccessToken()),
            body: { message: text, resetThread },
          },
        );

        setTurns((prev) => [
          ...prev,
          {
            id: `local-c-${Date.now()}`,
            role: "CONCIERGE",
            content: res.reply,
            handoffToGuide: res.handoffToGuide,
            createdAt: new Date().toISOString(),
          },
        ]);
        setCriteriaPills(res.criteriaPills);
        setClinics(res.recommendedClinics);
        setFollowUps(res.suggestedFollowUps);
        setHandoffToGuide(res.handoffToGuide);
      } catch (err) {
        pushToast(
          err instanceof ApiError
            ? err.detail
            : "Unable to reach SelectYourClinic right now.",
          "error",
        );
      } finally {
        setThinking(false);
      }
    },
    [thinking, getAccessToken, pushToast],
  );

  async function removeCriterionPill(key: ConciergeCriterionPill["key"]) {
    if (thinking) return;
    setThinking(true);
    try {
      const res = await apiRequest<ConciergeApiResponse>(
        "/api/v1/concierge/criteria",
        {
          method: "POST",
          auth: Boolean(getAccessToken()),
          retryOnUnauthorized: Boolean(getAccessToken()),
          body: { criteria: {}, removeKey: key },
        },
      );
      setCriteriaPills(res.criteriaPills);
      setClinics(res.recommendedClinics);
      setFollowUps(res.suggestedFollowUps);
      setHandoffToGuide(res.handoffToGuide);
      if (res.reply) {
        setTurns((prev) => [
          ...prev,
          {
            id: `local-c-${Date.now()}`,
            role: "CONCIERGE",
            content: res.reply,
            handoffToGuide: res.handoffToGuide,
            createdAt: new Date().toISOString(),
          },
        ]);
      }
    } catch {
      pushToast("Could not update filter criteria.", "error");
    } finally {
      setThinking(false);
    }
  }

  async function handleClinicIntentAction(
    clinic: ConciergeClinicCard,
    action: "SAVED" | "MATCHED",
  ) {
    if (!isAuthenticated) {
      setSignupError(null);
      setSignupTarget({ clinic, action });
      return;
    }

    setPendingActionKey(`${clinic.clinicId}:${action}`);
    try {
      let targetMatchId = clinic.matchId;
      if (!targetMatchId) {
        const attachRes = await apiRequest<ConciergeApiResponse>(
          "/api/v1/concierge/attach-guest",
          {
            method: "POST",
            body: { targetClinicId: clinic.clinicId, initialAction: action },
          },
        );
        setClinics(attachRes.recommendedClinics);
        pushToast(
          action === "MATCHED"
            ? `Matched with ${clinic.clinicName}. Encrypted chat is ready.`
            : `${clinic.clinicName} saved.`,
          "success",
        );
        return;
      }

      await apiRequest(`/api/v1/matches/${targetMatchId}/action`, {
        method: "POST",
        body: { action },
      });
      setClinics((prev) =>
        prev.map((c) =>
          c.clinicId === clinic.clinicId ? { ...c, matchState: action } : c,
        ),
      );
      pushToast(
        action === "MATCHED"
          ? `Matched with ${clinic.clinicName}. Encrypted chat is open.`
          : `${clinic.clinicName} saved to your list.`,
        "success",
      );
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.detail : "Could not update clinic choice.",
        "error",
      );
    } finally {
      setPendingActionKey(null);
    }
  }

  async function handleQuickSignupAndAttach(e: React.FormEvent) {
    e.preventDefault();
    if (!signupTarget) return;
    setSignupError(null);
    setSignupSubmitting(true);

    try {
      const cleanEmail = signupEmail.trim();
      const inferredFirst =
        cleanEmail.split("@")[0]?.replace(/[^a-zA-Z]/g, "").slice(0, 24) ||
        "Patient";

      await registerPatient({
        email: cleanEmail,
        password: signupPassword,
        firstName: inferredFirst,
        lastName: "SelectYourClinic",
        preferredLocale: "en",
        countryCode: "DE",
      });

      const attached = await apiRequest<ConciergeApiResponse>(
        "/api/v1/concierge/attach-guest",
        {
          method: "POST",
          body: {
            targetClinicId: signupTarget.clinic.clinicId,
            initialAction: signupTarget.action,
          },
        },
      );

      setClinics(attached.recommendedClinics);
      if (attached.turns && attached.turns.length > 0) {
        setTurns(attached.turns);
      }
      setCriteriaPills(attached.criteriaPills);

      const actionLabel =
        signupTarget.action === "MATCHED"
          ? "Account created & matched. Your conversation is saved."
          : "Account created & clinic saved.";
      setSignupTarget(null);
      setSignupPassword("");
      pushToast(actionLabel, "success");
    } catch (err) {
      setSignupError(
        err instanceof ApiError
          ? err.detail
          : "Unable to create your free space right now.",
      );
    } finally {
      setSignupSubmitting(false);
    }
  }

  const hasConversation = turns.length > 0 || clinics.length > 0;

  return (
    <div className="space-y-6">
      {!compactHeader && (
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-2.5 text-[14px] font-semibold text-[#1D3B2F]">
              <span
                className={[
                  "h-2.5 w-2.5 rounded-full bg-[#C4693F] shrink-0",
                  thinking ? "motion-safe:animate-pulse" : "",
                ].join(" ")}
                aria-hidden="true"
              />
              <span>SelectYourClinic</span>
            </div>
            <h2 className="text-[28px] md:text-[36px] font-semibold leading-[1.15] text-[#1D3B2F]">
              Tell us what matters to{" "}
              <span className="font-editorial-italic text-[#C4693F]">you</span>
              <span className="text-[#C4693F]">.</span>
            </h2>
            <p className="text-[16px] text-[#3F594E]">
              Describe your goal, budget, language, or travel window in one line
              — verified clinics from our registry appear immediately. No
              sign-up required to explore.
            </p>
          </div>

          <Link
            href="/onboarding"
            className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#A4522C] hover:underline shrink-0"
          >
            <span>Or prefer 4 quick questions</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      )}

      {/* Live Removable Criteria Pills */}
      {criteriaPills.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-2"
          aria-label="Active search criteria"
        >
          {criteriaPills.map((pill) => (
            <button
              key={pill.key}
              type="button"
              onClick={() => void removeCriterionPill(pill.key)}
              disabled={thinking}
              className="inline-flex items-center gap-2 rounded-full border border-[#1D3B2F]/20 bg-[#FFFDF8] px-3.5 py-1.5 text-[13px] font-semibold text-[#1D3B2F] hover:border-[#C4693F] hover:text-[#A4522C] transition-colors cursor-pointer"
              title="Click to remove filter and recalculate"
            >
              <span>{pill.label}</span>
              <X className="h-3.5 w-3.5 opacity-75" aria-hidden="true" />
            </button>
          ))}
        </div>
      )}

      <div
        className={
          hasConversation
            ? "grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
            : "space-y-5"
        }
      >
        {/* Left Column: Calm Editorial Conversation Flow */}
        <div
          className={
            hasConversation ? "lg:col-span-5 space-y-4" : "space-y-4"
          }
        >
          <Card surface="warm-white" className="p-5 md:p-6 space-y-4">
            {/* Starter intentions when conversation is fresh */}
            {turns.length === 0 ? (
              <div className="space-y-3">
                <p className="font-editorial-italic text-[21px] text-[#1D3B2F]">
                  Where should we begin?
                </p>
                <div className="flex flex-wrap gap-2">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void sendMessage(prompt)}
                      className="text-left rounded-2xl border border-[#1D3B2F]/16 bg-[#F3ECE1]/65 hover:bg-[#DDE6DB]/55 hover:border-[#1D3B2F]/40 px-3.5 py-2 text-[14px] font-medium text-[#1D3B2F] transition-colors cursor-pointer"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-3.5 max-h-[380px] overflow-y-auto pr-1">
                {turns.map((turn) => (
                  <div
                    key={turn.id}
                    className={
                      turn.role === "PATIENT"
                        ? "flex justify-end"
                        : "flex justify-start"
                    }
                  >
                    {turn.role === "PATIENT" ? (
                      <div className="max-w-[88%] rounded-2xl bg-[#1D3B2F] px-4 py-2.5 text-[15px] text-[#F3ECE1]">
                        {turn.content}
                      </div>
                    ) : (
                      <div className="flex items-start gap-2.5 max-w-[94%]">
                        <span
                          className="mt-2 h-2 w-2 rounded-full bg-[#C4693F] shrink-0"
                          aria-hidden="true"
                        />
                        <p className="text-[15px] leading-relaxed text-[#1D3B2F]">
                          {turn.content}
                        </p>
                      </div>
                    )}
                  </div>
                ))}

                {thinking && (
                  <div className="flex items-center gap-2.5 text-[14px] text-[#3F594E]">
                    <span
                      className="h-2.5 w-2.5 rounded-full bg-[#C4693F] motion-safe:animate-pulse"
                      aria-hidden="true"
                    />
                    <span className="font-editorial-italic text-[16px]">
                      Reviewing verified clinic data…
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Contextual Short Follow-up Pills */}
            {followUps.length > 0 && !thinking && (
              <div className="flex flex-wrap gap-2 pt-2 border-t border-[#1D3B2F]/10">
                {followUps.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => {
                      if (
                        f.toLowerCase().includes("compare") ||
                        f.toLowerCase().includes("comparer")
                      ) {
                        setCompareMode((v) => !v);
                      } else if (f.toLowerCase().includes("guide")) {
                        router.push("/guide");
                      } else {
                        void sendMessage(f);
                      }
                    }}
                    className="rounded-full border border-[#1D3B2F]/18 bg-[#F3ECE1]/55 hover:bg-[#DDE6DB] px-3 py-1.5 text-[13px] font-semibold text-[#1D3B2F] transition-colors cursor-pointer"
                  >
                    {f}
                  </button>
                ))}
              </div>
            )}

            {/* Input Form */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage(input);
              }}
              className="flex items-center gap-2.5 pt-1"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask in English or French (e.g. implants under €4,500, short stay)…"
                aria-label="Describe what kind of dental care you are looking for"
                className="flex-1 min-h-[48px] rounded-full border border-[#1D3B2F]/22 bg-[#FFFDF8] px-4 text-[15px] text-[#1D3B2F] placeholder:text-[#3F594E]/75"
              />
              <Button
                type="submit"
                size="md"
                loading={thinking}
                className="shrink-0 whitespace-nowrap"
                aria-label="Send message"
              >
                <Send className="h-4 w-4 inline mr-1.5" aria-hidden="true" />
                Ask
              </Button>
            </form>

            {turns.length > 0 && (
              <div className="flex items-center justify-between text-[12px] text-[#3F594E] pt-1">
                <span>Grounded directly in our verified clinic registry</span>
                <button
                  type="button"
                  onClick={() => {
                    setTurns([]);
                    setCriteriaPills([]);
                    setClinics([]);
                    setFollowUps([]);
                    setHandoffToGuide(false);
                  }}
                  className="inline-flex items-center gap-1 hover:text-[#1D3B2F] cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  New search
                </button>
              </div>
            )}
          </Card>

          {/* Calm Human Guide Handoff */}
          {handoffToGuide && (
            <Card surface="soft-sage" className="p-4 flex items-start gap-3">
              <MessageCircleHeart
                className="h-5 w-5 text-[#1D3B2F] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="space-y-1.5 flex-1">
                <p className="text-[14px] font-semibold text-[#1D3B2F]">
                  Prefer to talk through this with a real person?
                </p>
                <p className="text-[13px] text-[#3F594E]">
                  Our Patient Guides help clarify travel options or uncertainty
                  at zero cost, with zero pressure.
                </p>
                <Link
                  href="/guide"
                  className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#A4522C] underline underline-offset-4 pt-0.5"
                >
                  Talk to a Patient Guide
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </Card>
          )}
        </div>

        {/* Right / Bottom Stage: Live Interactive Clinic Cards (Desktop Split + Mobile Snap Carousel) */}
        {hasConversation && (
          <div className="lg:col-span-7 space-y-4 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[20px] font-semibold text-[#1D3B2F]">
                  {clinics.length > 0
                    ? `${clinics.length} verified clinic${clinics.length > 1 ? "s" : ""} matched`
                    : "No exact match for all filters"}
                </h3>
                <p className="text-[13px] text-[#3F594E]">
                  Indicative ranges set directly by each clinic.
                </p>
              </div>

              {clinics.length >= 2 && (
                <Button
                  variant={compareMode ? "primary" : "secondary"}
                  size="md"
                  onClick={() => setCompareMode((v) => !v)}
                  className="whitespace-nowrap"
                >
                  <GitCompare className="h-4 w-4 inline mr-1.5" aria-hidden="true" />
                  {compareMode ? "Card view" : "Compare side by side"}
                </Button>
              )}
            </div>

            {clinics.length === 0 ? (
              <Card surface="warm-white" className="p-6 text-center space-y-2">
                <p className="text-[16px] font-semibold text-[#1D3B2F]">
                  Try removing one criterion pill above
                </p>
                <p className="text-[14px] text-[#3F594E]">
                  Your clinic shortlist updates immediately with every adjustment.
                </p>
              </Card>
            ) : compareMode ? (
              /* Inline Desktop/Mobile Side-by-Side Comparison Matrix */
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {clinics.map((c, idx) => (
                  <Card
                    key={c.clinicId}
                    surface="warm-white"
                    bestFitBadge={idx === 0}
                    className="p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-3">
                      <ClinicLogo
                        logoUrl={c.logoUrl}
                        logoSurfaceTone={c.logoSurfaceTone}
                        clinicName={c.clinicName}
                        size="md"
                      />
                      <div>
                        <h4 className="text-[18px] font-semibold text-[#1D3B2F]">
                          {c.clinicName}
                        </h4>
                        <p className="text-[13px] text-[#3F594E]">
                          {c.district}, {c.city}
                        </p>
                      </div>
                      <dl className="space-y-2 text-[14px] pt-2 border-t border-[#1D3B2F]/10">
                        <div>
                          <dt className="text-[#3F594E]">Clinical fit</dt>
                          <dd className="font-bold text-[#A4522C] tabular-price">
                            {c.suitabilityScore}%
                          </dd>
                        </div>
                        {c.indicativeRange && (
                          <>
                            <div>
                              <dt className="text-[#3F594E]">Indicative price</dt>
                              <dd className="font-extrabold text-[#1D3B2F] tabular-price">
                                €{c.indicativeRange.priceMinEur.toLocaleString("en-US")} – €
                                {c.indicativeRange.priceMaxEur.toLocaleString("en-US")}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-[#3F594E]">Stay &amp; visits</dt>
                              <dd className="font-semibold text-[#1D3B2F]">
                                {c.indicativeRange.stayDaysMin}–
                                {c.indicativeRange.stayDaysMax} days ·{" "}
                                {c.indicativeRange.visitsCount} visits
                              </dd>
                            </div>
                          </>
                        )}
                        <div>
                          <dt className="text-[#3F594E]">Aftercare</dt>
                          <dd className="text-[#1D3B2F]">{c.aftercarePolicy}</dd>
                        </div>
                      </dl>
                    </div>

                    <Button
                      size="md"
                      fullWidth
                      disabled={c.matchState === "MATCHED"}
                      loading={pendingActionKey === `${c.clinicId}:MATCHED`}
                      onClick={() => void handleClinicIntentAction(c, "MATCHED")}
                    >
                      {c.matchState === "MATCHED" ? "Matched" : "Match"}
                    </Button>
                  </Card>
                ))}
              </div>
            ) : (
              /* Mobile Horizontal Snap Carousel + Desktop Stacked Cards */
              <div className="flex lg:grid lg:grid-cols-1 gap-4 overflow-x-auto lg:overflow-visible snap-x snap-mandatory pb-2 lg:pb-0">
                {clinics.map((c, idx) => (
                  <Card
                    key={c.clinicId}
                    surface="warm-white"
                    bestFitBadge={idx === 0}
                    className="w-[86%] sm:w-[70%] lg:w-full shrink-0 snap-center p-5 md:p-6 space-y-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3.5 min-w-0">
                        <ClinicLogo
                          logoUrl={c.logoUrl}
                          logoSurfaceTone={c.logoSurfaceTone}
                          clinicName={c.clinicName}
                          size="md"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[13px] font-bold text-[#A4522C] tabular-price">
                              {c.suitabilityScore}% match
                            </span>
                            {c.isFeaturedPartner && (
                              <Badge tone="featured">Featured</Badge>
                            )}
                          </div>
                          <h4 className="text-[20px] font-semibold text-[#1D3B2F] truncate">
                            {c.clinicName}
                          </h4>
                          <p className="text-[14px] text-[#3F594E]">
                            {c.district}, {c.city}
                          </p>
                        </div>
                      </div>

                      {c.indicativeRange && (
                        <div className="text-right shrink-0">
                          <span className="block text-[11px] text-[#3F594E]">
                            from
                          </span>
                          <span className="tabular-price text-[22px] md:text-[26px] font-extrabold text-[#1D3B2F]">
                            €{c.indicativeRange.priceMinEur.toLocaleString("en-US")}
                          </span>
                        </div>
                      )}
                    </div>

                    {c.indicativeRange && (
                      <p className="text-[14px] text-[#1D3B2F] font-medium">
                        {c.indicativeRange.treatmentName} ·{" "}
                        {c.indicativeRange.stayDaysMin}–
                        {c.indicativeRange.stayDaysMax} days ·{" "}
                        {c.indicativeRange.visitsCount} visits
                      </p>
                    )}

                    <ul className="space-y-1.5 pt-2 border-t border-[#1D3B2F]/10">
                      {c.fitReasons.slice(0, 3).map((r) => (
                        <li
                          key={r.code}
                          className="flex items-start gap-2 text-[14px] text-[#3F594E]"
                        >
                          <CheckCircle2
                            className="h-4 w-4 text-[#C4693F] shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span>{r.label}</span>
                        </li>
                      ))}
                    </ul>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#1D3B2F]/10">
                      <Button
                        variant="secondary"
                        size="md"
                        onClick={() => setDetailClinic(c)}
                      >
                        Details
                      </Button>

                      {c.matchState === "MATCHED" && c.matchId ? (
                        <Link href={`/matches/${c.matchId}`} className="flex-1">
                          <Button fullWidth size="md">
                            <MessageSquare
                              className="h-4 w-4 inline mr-1.5"
                              aria-hidden="true"
                            />
                            Open encrypted chat
                          </Button>
                        </Link>
                      ) : (
                        <>
                          <Button
                            variant="secondary"
                            size="md"
                            disabled={c.matchState === "SAVED"}
                            loading={pendingActionKey === `${c.clinicId}:SAVED`}
                            onClick={() => void handleClinicIntentAction(c, "SAVED")}
                          >
                            <Bookmark
                              className="h-4 w-4 inline mr-1"
                              aria-hidden="true"
                            />
                            {c.matchState === "SAVED" ? "Saved" : "Save"}
                          </Button>
                          <Button
                            variant="primary"
                            size="md"
                            className="flex-1"
                            loading={pendingActionKey === `${c.clinicId}:MATCHED`}
                            onClick={() =>
                              void handleClinicIntentAction(c, "MATCHED")
                            }
                          >
                            <Check
                              className="h-4 w-4 inline mr-1"
                              aria-hidden="true"
                            />
                            Match
                          </Button>
                        </>
                      )}
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Mobile / Desktop Transparent Dossier BottomSheet */}
      <BottomSheet
        open={Boolean(detailClinic)}
        onClose={() => setDetailClinic(null)}
        title={detailClinic?.clinicName ?? "Clinic details"}
      >
        {detailClinic && (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <ClinicLogo
                logoUrl={detailClinic.logoUrl}
                logoSurfaceTone={detailClinic.logoSurfaceTone}
                clinicName={detailClinic.clinicName}
                size="md"
              />
              <div>
                <p className="text-[15px] text-[#3F594E]">
                  {detailClinic.district}, {detailClinic.city}
                </p>
                <p className="text-[14px] font-bold text-[#A4522C] tabular-price">
                  {detailClinic.suitabilityScore}% fit
                </p>
              </div>
            </div>
            <p className="text-[15px] text-[#1D3B2F]">
              <strong>Aftercare:</strong> {detailClinic.aftercarePolicy}
            </p>
            <p className="text-[14px] text-[#3F594E]">
              <strong>Languages:</strong>{" "}
              {detailClinic.languagesSpoken.map((l) => l.toUpperCase()).join(", ")}
            </p>
            {detailClinic.highlights.length > 0 && (
              <div className="space-y-1">
                <p className="text-[14px] font-semibold text-[#1D3B2F]">
                  Verified highlights
                </p>
                <ul className="list-disc pl-5 text-[14px] text-[#3F594E] space-y-1">
                  {detailClinic.highlights.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
              </div>
            )}
            <p className="text-[12px] text-[#3F594E]">
              {detailClinic.indicativeRange?.priceConfirmedByClinicDisclaimer ??
                "Treatment prices are set and confirmed by each clinic."}
            </p>
          </div>
        )}
      </BottomSheet>

      {/* Ultra-Lightweight 2-Field Account Modal on Save/Match */}
      <Modal
        open={Boolean(signupTarget)}
        onClose={() => setSignupTarget(null)}
        title={
          signupTarget
            ? `${signupTarget.action === "MATCHED" ? "Match" : "Save"} ${signupTarget.clinic.clinicName}`
            : "Save your match"
        }
      >
        <form onSubmit={handleQuickSignupAndAttach} className="space-y-4">
          <p className="text-[15px] text-[#3F594E]">
            Create a free encrypted patient space in 10 seconds to keep your
            conversation, shortlist, and direct clinic messaging.
          </p>

          {signupError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-[#8C2D19]/40 bg-[#8C2D19]/8 p-3 text-[14px] text-[#8C2D19]"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{signupError}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="concierge-quick-email"
              className="block text-[14px] font-semibold text-[#1D3B2F]"
            >
              Email
            </label>
            <input
              id="concierge-quick-email"
              type="email"
              required
              value={signupEmail}
              onChange={(e) => setSignupEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full min-h-[46px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-3.5 text-[15px] text-[#1D3B2F]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="concierge-quick-password"
              className="block text-[14px] font-semibold text-[#1D3B2F]"
            >
              Password (min. 12 characters)
            </label>
            <input
              id="concierge-quick-password"
              type="password"
              required
              minLength={12}
              value={signupPassword}
              onChange={(e) => setSignupPassword(e.target.value)}
              placeholder="Choose a strong password"
              className="w-full min-h-[46px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-3.5 text-[15px] text-[#1D3B2F]"
            />
          </div>

          <Button
            type="submit"
            fullWidth
            size="lg"
            loading={signupSubmitting}
          >
            Continue &amp; keep my selection
          </Button>

          <p className="text-[12px] text-[#3F594E] flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              Already have an account?{" "}
              <Link
                href="/login?next=/"
                className="font-semibold text-[#A4522C] underline"
              >
                Sign in
              </Link>
              .
            </span>
          </p>
        </form>
      </Modal>
    </div>
  );
}
