"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, MessageCircleHeart } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { PhoneCountryInput, isValidE164 } from "@/components/PhoneCountryInput";
import {
  Button,
  Card,
  StepProgress,
  useToast,
} from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

type TreatmentIntent =
  | "IMPLANTS"
  | "VENEERS_CROWNS"
  | "FULL_SMILE"
  | "NOT_SURE_YET";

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

export default function OnboardingPage() {
  const router = useRouter();
  const { isAuthenticated, registerPatient } = useAuth();
  const { pushToast } = useToast();

  const [step, setStep] = useState(1);
  const [intent, setIntent] = useState<TreatmentIntent>("IMPLANTS");
  const [priorities, setPriorities] = useState<string[]>(["TRANSPARENT_PRICING"]);
  const [budgetEurMax, setBudgetEurMax] = useState<number | null>(5500);
  const [timeline, setTimeline] = useState("WITHIN_3_MONTHS");
  const [preferredLocale, setPreferredLocale] = useState<
    "en" | "fr" | "de" | "tr"
  >("en");

  // Optional inline phone-first quick-account fields when user is not logged in yet at Step 4
  const [quickFirst, setQuickFirst] = useState("");
  const [quickLast, setQuickLast] = useState("");
  const [quickPhone, setQuickPhone] = useState("");
  const [quickCountry, setQuickCountry] = useState("FR");
  const [quickPassword, setQuickPassword] = useState("");
  const [quickError, setQuickError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [guidePromptResult, setGuidePromptResult] = useState<{
    guideRecommended: boolean;
  } | null>(null);

  function togglePriority(id: string) {
    setPriorities((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id],
    );
  }

  async function handleComplete(e?: React.FormEvent) {
    e?.preventDefault();
    setQuickError(null);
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
        });
      }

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
            step4Availability: { preferredLocale },
          },
        },
      );

      const disc = await apiRequest<{
        guideRecommended: boolean;
        items: unknown[];
      }>("/api/v1/matches/discover", {
        method: "POST",
        body: { qualificationId: qual.id },
      });

      if (disc.guideRecommended) {
        setGuidePromptResult({ guideRecommended: true });
      } else {
        pushToast("Your personal clinic matches are ready.", "success");
        router.push("/discover");
      }
    } catch (err) {
      if (err instanceof ApiError) {
        pushToast(err.detail, "error");
      } else {
        pushToast("Could not save your preferences. Please retry.", "error");
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (guidePromptResult?.guideRecommended) {
    return (
      <AppShell>
        <div className="mx-auto max-w-xl px-4 py-10 md:py-16">
          <Card surface="warm-white" bestFitBadge className="p-7 md:p-9 space-y-6">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#DDE6DB] text-[#1D3B2F]">
              <MessageCircleHeart className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="space-y-2">
              <h1 className="text-[28px] md:text-[32px] font-semibold leading-tight text-[#1D3B2F]">
                Not sure yet? A Patient Guide helps for{" "}
                <span className="font-editorial-italic text-[#C4693F]">
                  you
                </span>
                <span className="text-[#C4693F]">.</span>
              </h1>
              <p className="text-[17px] text-[#3F594E]">
                We prepared your diagnostic-friendly clinic matches, and we also
                recommend speaking freely with a multilingual Patient Guide
                before deciding.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-3">
              <Link href="/guide" className="flex-1">
                <Button fullWidth size="lg">
                  Request a free Patient Guide
                </Button>
              </Link>
              <Link href="/discover" className="flex-1">
                <Button fullWidth variant="secondary" size="lg">
                  Browse matches first
                </Button>
              </Link>
            </div>
          </Card>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-2xl px-4 py-8 md:py-14 space-y-7">
        <div className="space-y-3">
          <StepProgress currentStep={step} totalSteps={4} />
          <h1 className="text-[30px] md:text-[38px] font-semibold leading-[1.15] text-[#1D3B2F]">
            {step === 1 && (
              <>
                Tell us what matters to{" "}
                <span className="font-editorial-italic text-[#C4693F]">
                  you
                </span>
                <span className="text-[#C4693F]">.</span>
              </>
            )}
            {step === 2 && (
              <>
                What matters most for{" "}
                <span className="font-editorial-italic text-[#C4693F]">
                  your
                </span>{" "}
                care<span className="text-[#C4693F]">.</span>
              </>
            )}
            {step === 3 && (
              <>
                Budget &amp; timing that suit{" "}
                <span className="font-editorial-italic text-[#C4693F]">
                  you
                </span>
                <span className="text-[#C4693F]">.</span>
              </>
            )}
            {step === 4 && (
              <>
                Ready to see{" "}
                <span className="font-editorial-italic text-[#C4693F]">
                  your
                </span>{" "}
                matches<span className="text-[#C4693F]">.</span>
              </>
            )}
          </h1>
        </div>

        {/* Step 1: Treatment Intent */}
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
                    <p className="text-[18px] font-semibold text-[#1D3B2F]">
                      {opt.title}
                    </p>
                    <p className="text-[15px] text-[#3F594E]">{opt.subtitle}</p>
                  </div>
                  {selected && (
                    <span className="text-[14px] font-semibold text-[#A4522C] shrink-0">
                      Selected
                    </span>
                  )}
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
                      "h-6 w-6 rounded-full border-2 flex items-center justify-center shrink-0",
                      checked ? "border-[#1D3B2F]" : "border-[#1D3B2F]/45",
                    ].join(" ")}
                  >
                    {checked && (
                      <span className="h-3 w-3 rounded-full bg-[#C4693F]" />
                    )}
                  </span>
                  <span className="flex-1 text-[17px] font-semibold text-[#1D3B2F]">
                    {opt.label}
                  </span>
                  {checked && (
                    <span className="text-[14px] font-semibold text-[#A4522C]">
                      Selected
                    </span>
                  )}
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
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {BUDGET_OPTIONS.map((b) => {
                  const selected = budgetEurMax === b.value;
                  return (
                    <button
                      key={b.label}
                      type="button"
                      onClick={() => setBudgetEurMax(b.value)}
                      className={[
                        "rounded-2xl p-4 text-left bg-[#FFFDF8] transition-colors cursor-pointer",
                        selected
                          ? "border-2 border-[#1D3B2F]"
                          : "border border-[#1D3B2F]/16 hover:border-[#1D3B2F]/45",
                      ].join(" ")}
                    >
                      <span className="block text-[16px] font-semibold text-[#1D3B2F]">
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
              <div className="space-y-2.5">
                {TIMELINE_OPTIONS.map((t) => {
                  const selected = timeline === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTimeline(t.id)}
                      className={[
                        "w-full rounded-2xl p-4 text-left bg-[#FFFDF8] flex items-center justify-between cursor-pointer",
                        selected
                          ? "border-2 border-[#1D3B2F]"
                          : "border border-[#1D3B2F]/16 hover:border-[#1D3B2F]/45",
                      ].join(" ")}
                    >
                      <span className="text-[16px] font-semibold text-[#1D3B2F]">
                        {t.label}
                      </span>
                      {selected && (
                        <span className="h-3 w-3 rounded-full bg-[#C4693F]" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Step 4: Language + Summary (+ phone-first quick signup if needed) */}
        {step === 4 && (
          <form onSubmit={handleComplete} noValidate className="space-y-5">
            <Card surface="warm-white" className="p-5 space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="onb-locale"
                  className="block text-[15px] font-semibold text-[#1D3B2F]"
                >
                  Preferred care language
                </label>
                <select
                  id="onb-locale"
                  value={preferredLocale}
                  onChange={(e) =>
                    setPreferredLocale(
                      e.target.value as "en" | "fr" | "de" | "tr",
                    )
                  }
                  className="w-full min-h-[48px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-3 text-[16px] text-[#1D3B2F]"
                >
                  <option value="en">English</option>
                  <option value="fr">French</option>
                  <option value="de">German</option>
                  <option value="tr">Turkish</option>
                </select>
              </div>

              <div className="rounded-2xl bg-[#F3ECE1] p-4 text-[15px] text-[#3F594E] space-y-1">
                <p>
                  <strong className="text-[#1D3B2F]">Care goal:</strong>{" "}
                  {TREATMENT_OPTIONS.find((t) => t.value === intent)?.title}
                </p>
                <p>
                  <strong className="text-[#1D3B2F]">Budget ceiling:</strong>{" "}
                  {budgetEurMax
                    ? `€${budgetEurMax.toLocaleString("en-US")}`
                    : "Flexible"}
                </p>
              </div>
            </Card>

            {!isAuthenticated && (
              <Card surface="soft-sage" className="p-5 space-y-4">
                <div className="space-y-1">
                  <h2 className="text-[18px] font-semibold text-[#1D3B2F]">
                    Your selection is ready — create your access in 15 seconds
                  </h2>
                  <p className="text-[14px] text-[#3F594E]">
                    100% free, no email required — or{" "}
                    <Link
                      href="/login?next=/onboarding"
                      className="font-semibold text-[#A4522C] underline"
                    >
                      sign in
                    </Link>
                    , or{" "}
                    <Link
                      href="/discover"
                      className="font-semibold text-[#1D3B2F] underline"
                    >
                      explore freely without an account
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

            <div className="flex items-center gap-3 pt-2">
              <Button
                type="button"
                variant="secondary"
                size="lg"
                onClick={() => setStep(3)}
              >
                <ArrowLeft className="h-4 w-4 inline mr-1" />
                Back
              </Button>
              <Button
                type="submit"
                fullWidth
                size="lg"
                loading={submitting}
              >
                Get my free matches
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
                onClick={() => setStep((s) => s - 1)}
              >
                Back
              </Button>
            )}
            <Button
              fullWidth
              size="lg"
              onClick={() => setStep((s) => s + 1)}
            >
              Continue
            </Button>
          </div>
        )}
      </div>
    </AppShell>
  );
}
