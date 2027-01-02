"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ArrowDown,
  ArrowRight,
  Check,
  ChevronDown,
  Lock,
  LogIn,
  ShieldCheck,
} from "lucide-react";
import { Button, ClinicLogo, useToast } from "@/design-system";
import { PatientAuthForm } from "@/components/PatientAuthForm";
import { useAuth } from "@/lib/auth-context";
import { getDefaultHomeForUser } from "@/lib/role-routing";

export interface LandingPublicClinic {
  id: string;
  slug: string;
  name: string;
  countryCode: string;
  city: string;
  district: string;
  languagesSpoken: string[];
  aftercarePolicy: string;
  logoUrl: string | null;
  logoSurfaceTone: "LIGHT" | "DARK";
  pricingLocked: boolean;
  treatments: Array<{
    treatmentId: string;
    treatmentSlug: string;
    treatmentName: string;
    pricingLocked: boolean;
    stayDaysMin: number;
    stayDaysMax: number;
    visitsCount: number;
    remoteAftercareIncluded: boolean;
    priceConfirmedByClinicDisclaimer: string;
  }>;
}

const SMOOTH_SPRING = {
  type: "spring" as const,
  stiffness: 260,
  damping: 26,
  mass: 0.9,
};

const SNAPPY_SPRING = {
  type: "spring" as const,
  stiffness: 420,
  damping: 30,
  mass: 0.8,
};

const SOCIAL_LINKS = [
  { name: "Instagram", href: "https://www.instagram.com/select_yourclinic" },
  { name: "TikTok", href: "https://tiktok.com/@selectyourclinic" },
  {
    name: "Facebook",
    href: "https://www.facebook.com/profile.php?id=61574788304817",
  },
  { name: "Pinterest", href: "https://pinterest.com/selectyourclinic" },
  { name: "YouTube", href: "https://youtube.com/@selectyourclinic" },
] as const;

const FAQ_ITEMS = [
  {
    q: "Is SelectYourClinic free for patients?",
    a: "Yes. Patients never pay to match with verified clinics, message clinics, or speak with a human Patient Guide. Audited partner clinics fund the platform.",
  },
  {
    q: "When do clinics see my personal details?",
    a: "Clinics only see your anonymous case number until you approve the match and choose that clinic. Your phone number and email are never shared without your consent.",
  },
  {
    q: "Can a clinic pay to rank first even if it does not fit my case?",
    a: "No. Suitability is calculated strictly from your clinical needs, language, stay length, and aftercare requirements. Visibility boosts are hard-capped and blocked for poor clinical fits.",
  },
  {
    q: "How are my dental photos and medical records protected?",
    a: "Every photo or panoramic X-ray is re-encoded to strip all EXIF and GPS metadata and stored in an isolated encrypted vault. You can revoke clinic access in one click.",
  },
];

const COMPARISON_ROWS = [
  {
    topic: "Clinic selection",
    alone: "Paid ads, sponsored rankings, and unverified credentials.",
    syc: "12 audited partner clinics matched strictly to your clinical case.",
  },
  {
    topic: "Pricing clarity",
    alone: "Bait prices before anyone reviews your case or aftercare needs.",
    syc: "Compare clinical standards first. Pricing is shared after consultation.",
  },
  {
    topic: "Medical privacy",
    alone: "Sending X-rays and phone numbers over unencrypted chat apps.",
    syc: "Case-number anonymity, encrypted vault, and automatic EXIF removal.",
  },
  {
    topic: "Human guidance",
    alone: "High-pressure commission brokers calling repeatedly.",
    syc: "Calm multilingual Patient Guides available at no cost when you ask.",
  },
];

const PROCESS_STEPS = [
  {
    step: "01",
    title: "Share your case anonymously",
    body: "Sign up in 15 seconds, capture 6 guided dental photos, and add a short text or voice note. Clinics only see your case number.",
  },
  {
    step: "02",
    title: "Review your clinic match",
    body: "See why an audited clinic fits your case across specialty, languages spoken, stay length, and remote aftercare.",
  },
  {
    step: "03",
    title: "Approve & receive your plan",
    body: "Approve the match to open encrypted chat, complete your consultation, and receive your personalized treatment plan and price.",
  },
];

function Reveal({
  children,
  delay = 0,
  className = "",
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.15 }}
      transition={reduced ? { duration: 0 } : { ...SMOOTH_SPRING, delay }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function LandingExperience({
  clinicsWithLogos,
}: {
  clinicsWithLogos: LandingPublicClinic[];
}) {
  const router = useRouter();
  const reduced = useReducedMotion();
  const { isAuthenticated, user } = useAuth();
  const { pushToast } = useToast();

  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(null);
  const [formInView, setFormInView] = useState(false);
  const [footerInView, setFooterInView] = useState(false);
  const [hasScrolled, setHasScrolled] = useState(false);
  const formSectionRef = useRef<HTMLElement | null>(null);
  const footerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onScroll = () => {
      setHasScrolled(window.scrollY > 180);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const formEl = formSectionRef.current;
    const footEl = footerRef.current;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.target === formEl) {
            setFormInView(entry.isIntersecting);
          } else if (entry.target === footEl) {
            setFooterInView(entry.isIntersecting);
          }
        }
      },
      { threshold: 0.15 },
    );
    if (formEl) observer.observe(formEl);
    if (footEl) observer.observe(footEl);
    return () => observer.disconnect();
  }, []);

  const scrollToForm = () => {
    const el = formSectionRef.current;
    if (!el) return;
    el.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    window.setTimeout(() => {
      const firstInput = el.querySelector<HTMLInputElement>("input");
      firstInput?.focus({ preventScroll: true });
    }, 450);
  };

  const marqueeItems =
    clinicsWithLogos.length > 0
      ? [...clinicsWithLogos, ...clinicsWithLogos]
      : [];

  return (
    <div className="min-h-dvh flex flex-col">
      {/* 1. HERO — Calm, restrained editorial introduction */}
      <section className="mx-auto w-full max-w-[1160px] px-5 md:px-8 pt-6 md:pt-10 pb-12 md:pb-18">
        <div className="flex items-center justify-between pb-10 md:pb-14">
          <img
            src="/brand/logo-light.svg"
            alt="select your clinic"
            className="h-6 md:h-7 w-auto"
          />
          {isAuthenticated ? (
            <Link
              href="/discover"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#1D3B2F] px-4 py-2 text-[14px] font-semibold text-[#F3ECE1] hover:bg-[#152D23] transition-colors"
            >
              <span>Open my space</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          ) : (
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 px-2 py-1.5 text-[14px] font-semibold text-[#1D3B2F] hover:text-[#A4522C] transition-colors"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              <span>Sign in</span>
            </Link>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
          {/* Left Editorial Column (4 elements max on mobile: brand mark above, headline, 2-line subhead, 1 primary CTA) */}
          <div className="lg:col-span-7 space-y-5">
            <h1 className="text-[38px] sm:text-[50px] lg:text-[60px] font-semibold leading-[1.05] tracking-[-0.025em] text-[#1D3B2F]">
              Find the right dental clinic for{" "}
              <span className="font-editorial-italic text-[#C4693F] text-[1.06em]">
                you
              </span>
              <span className="text-[#C4693F]">.</span>
            </h1>

            <p className="max-w-xl text-[17px] md:text-[19px] leading-[1.55] text-[#3F594E]">
              Match with {clinicsWithLogos.length || 12} audited dental clinics
              based on your clinical case. Your identity stays private behind a
              case number, and pricing is shared after consultation.
            </p>

            <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-2">
              {isAuthenticated ? (
                <Link href="/discover" className="sm:w-auto">
                  <Button fullWidth size="lg">
                    Continue to your clinics
                    <ArrowRight
                      className="h-4 w-4 inline ml-2"
                      aria-hidden="true"
                    />
                  </Button>
                </Link>
              ) : (
                <>
                  <Button
                    size="lg"
                    onClick={scrollToForm}
                    className="sm:w-auto"
                  >
                    Start your free case
                    <ArrowDown
                      className="h-4 w-4 inline ml-2"
                      aria-hidden="true"
                    />
                  </Button>
                  <Link
                    href="/login"
                    className="hidden sm:inline-flex items-center px-3 py-2 text-[15px] font-semibold text-[#1D3B2F] hover:text-[#A4522C] transition-colors"
                  >
                    Already have an account? Sign in
                  </Link>
                </>
              )}
            </div>

            <p className="hidden sm:flex items-center gap-2 pt-1 text-[13.5px] text-[#3F594E]">
              <Lock
                className="h-3.5 w-3.5 text-[#1D3B2F] shrink-0"
                aria-hidden="true"
              />
              <span>
                Free for patients. Encrypted medical vault with EXIF/GPS
                removal.
              </span>
            </p>
          </div>

          {/* Right Desktop Clinical Overview Panel (hidden on mobile to eliminate empty-frame void) */}
          <div className="hidden lg:block lg:col-span-5">
            <div className="rounded-3xl border border-[#1D3B2F]/14 bg-[#FFFDF8] p-7 space-y-6">
              <div className="flex items-center justify-between border-b border-[#1D3B2F]/10 pb-4">
                <div>
                  <p className="text-[12px] font-semibold uppercase tracking-wider text-[#A4522C]">
                    Patient Protocol
                  </p>
                  <p className="text-[17px] font-semibold text-[#1D3B2F]">
                    Choice, made clear.
                  </p>
                </div>
                <span className="text-[12px] font-mono text-[#3F594E]">
                  Case #SYC-4821
                </span>
              </div>

              <div className="divide-y divide-[#1D3B2F]/10">
                {[
                  {
                    label: "01. Private intake",
                    detail: "6 guided dental photos + text or voice note",
                  },
                  {
                    label: "02. Clinical match",
                    detail: "Audited specialty, language & remote aftercare",
                  },
                  {
                    label: "03. Approved plan",
                    detail: "Treatment plan & price shared after consultation",
                  },
                ].map((row) => (
                  <div
                    key={row.label}
                    className="py-3.5 first:pt-0 last:pb-0 flex items-start justify-between gap-4"
                  >
                    <span className="text-[13.5px] font-semibold text-[#1D3B2F] whitespace-nowrap">
                      {row.label}
                    </span>
                    <span className="text-[13.5px] text-[#3F594E] text-right">
                      {row.detail}
                    </span>
                  </div>
                ))}
              </div>

              <div className="border-t border-[#1D3B2F]/10 pt-4 flex items-center gap-2 text-[12.5px] text-[#3F594E]">
                <ShieldCheck
                  className="h-4 w-4 text-[#1D3B2F] shrink-0"
                  aria-hidden="true"
                />
                <span>
                  Personal contact details stay hidden until you approve a
                  match.
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. PARTNER CLINICS STRIP — Bare logos directly on Ivory surface, zero inner card borders */}
      {clinicsWithLogos.length > 0 && (
        <section
          aria-label="Verified partner clinics"
          className="border-y border-[#1D3B2F]/12 py-7 overflow-hidden"
        >
          <div className="mx-auto max-w-[1160px] px-5 md:px-8 pb-5 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12.5px] font-semibold uppercase tracking-wider text-[#3F594E]">
              Audited partner clinics ({clinicsWithLogos.length})
            </p>
            <span className="text-[13px] text-[#3F594E]">
              Verified accreditations · Remote post-op aftercare
            </span>
          </div>

          <div className="syc-marquee-wrap relative overflow-hidden">
            <div className="syc-marquee-track items-center gap-10 px-6">
              {marqueeItems.map((c, idx) => (
                <div
                  key={`${c.id}-${idx}`}
                  className="inline-flex items-center gap-2.5 shrink-0"
                >
                  <ClinicLogo
                    logoUrl={c.logoUrl}
                    logoSurfaceTone={c.logoSurfaceTone}
                    clinicName={c.name}
                    variant="bare"
                  />
                  <span className="text-[13px] font-medium text-[#3F594E] whitespace-nowrap">
                    {c.name}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* 3. HOW IT WORKS — Clean horizontal typographic step list with 1px hairline rules (no boxes) */}
      <section className="mx-auto w-full max-w-[1160px] px-5 md:px-8 py-14 md:py-20 space-y-10">
        <Reveal className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="max-w-xl space-y-2">
            <p className="text-[12.5px] font-semibold uppercase tracking-wider text-[#A4522C]">
              How it works
            </p>
            <h2 className="text-[28px] md:text-[34px] font-semibold leading-[1.15] text-[#1D3B2F]">
              From case intake to confirmed plan, without the noise
            </h2>
          </div>
          {!isAuthenticated && (
            <button
              type="button"
              onClick={scrollToForm}
              className="hidden md:inline-flex items-center gap-1.5 text-[14.5px] font-semibold text-[#A4522C] hover:underline cursor-pointer"
            >
              <span>Create your free access</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </Reveal>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 md:gap-10">
          {PROCESS_STEPS.map((item, idx) => (
            <Reveal
              key={item.step}
              delay={idx * 0.06}
              className="border-t border-[#1D3B2F]/18 pt-5 space-y-2.5"
            >
              <span className="block text-[12.5px] font-mono font-semibold text-[#A4522C]">
                {item.step}
              </span>
              <h3 className="text-[19px] font-semibold text-[#1D3B2F]">
                {item.title}
              </h3>
              <p className="text-[15px] leading-relaxed text-[#3F594E]">
                {item.body}
              </p>
            </Reveal>
          ))}
        </div>
      </section>

      {/* 4. WHY SELECTYOURCLINIC — Single editorial 2-column comparison table */}
      <section className="border-y border-[#1D3B2F]/12 bg-[#FFFDF8]">
        <div className="mx-auto max-w-[1160px] px-5 md:px-8 py-14 md:py-20 space-y-8">
          <Reveal className="max-w-xl space-y-2">
            <p className="text-[12.5px] font-semibold uppercase tracking-wider text-[#A4522C]">
              Why SelectYourClinic
            </p>
            <h2 className="text-[28px] md:text-[34px] font-semibold leading-[1.15] text-[#1D3B2F]">
              Built for clinical clarity, not sales pressure
            </h2>
          </Reveal>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1D3B2F]/18 text-[12.5px] font-semibold uppercase tracking-wider text-[#3F594E]">
                  <th className="py-3 pr-6 w-1/4">Area</th>
                  <th className="py-3 pr-6 w-[37.5%]">Searching alone</th>
                  <th className="py-3 w-[37.5%] text-[#1D3B2F]">
                    With SelectYourClinic
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1D3B2F]/12 text-[15px]">
                {COMPARISON_ROWS.map((row) => (
                  <tr key={row.topic} className="align-top">
                    <td className="py-5 pr-6 font-semibold text-[#1D3B2F]">
                      {row.topic}
                    </td>
                    <td className="py-5 pr-6 text-[#3F594E] leading-relaxed">
                      {row.alone}
                    </td>
                    <td className="py-5 text-[#1D3B2F] font-medium leading-relaxed">
                      <span className="inline-flex items-start gap-2">
                        <Check
                          className="h-4 w-4 text-[#1D3B2F] shrink-0 mt-1"
                          aria-hidden="true"
                        />
                        <span>{row.syc}</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 5. REGISTRATION FORM */}
      <section
        id="quick-register"
        ref={formSectionRef}
        className="mx-auto w-full max-w-[1160px] px-5 md:px-8 py-14 md:py-20 scroll-mt-6"
      >
        <Reveal>
          <div className="grid grid-cols-1 lg:grid-cols-12 rounded-3xl border border-[#1D3B2F]/15 overflow-hidden">
            {/* Left Evergreen Editorial Panel */}
            <div className="lg:col-span-5 bg-[#1D3B2F] text-[#F3ECE1] p-7 md:p-10 flex flex-col justify-between gap-8">
              <div className="space-y-3">
                <p className="text-[12px] font-semibold uppercase tracking-wider text-[#E89A73]">
                  Free for patients · Takes 15 seconds
                </p>
                <h2 className="text-[28px] md:text-[34px] font-semibold leading-[1.12] text-[#F3ECE1]">
                  Start your private dental case
                </h2>
                <p className="text-[15px] leading-relaxed text-[#F3ECE1]/82">
                  Create your encrypted patient account to share your case
                  anonymously, review matched clinics, and receive your
                  consultation plan.
                </p>
              </div>

              <ul className="space-y-3 text-[14.5px] text-[#F3ECE1]/88 border-t border-[#F3ECE1]/14 pt-6">
                {[
                  "Case-number anonymity until you approve a clinic",
                  "Pricing shared after clinical consultation",
                  "Direct encrypted chat and free human Patient Guides",
                  "Private medical vault with automatic EXIF/GPS removal",
                ].map((benefit) => (
                  <li key={benefit} className="flex items-start gap-2.5">
                    <Check
                      className="h-4 w-4 text-[#E89A73] shrink-0 mt-1"
                      aria-hidden="true"
                    />
                    <span>{benefit}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Right Warm-White Signup / Login Form */}
            <div className="lg:col-span-7 bg-[#FFFDF8] p-6 md:p-10 flex flex-col justify-center">
              {isAuthenticated ? (
                <div className="space-y-4 py-4">
                  <p className="text-[12.5px] font-semibold uppercase tracking-wider text-[#A4522C]">
                    Signed in
                  </p>
                  <h3 className="text-[24px] font-semibold text-[#1D3B2F]">
                    Welcome back
                    {user?.firstName ? `, ${user.firstName}` : ""}
                  </h3>
                  <p className="text-[15px] text-[#3F594E]">
                    Your encrypted patient space is active. Continue to your
                    clinics or check your active matches.
                  </p>
                  <div className="flex flex-wrap gap-3 pt-2">
                    <Link href="/discover">
                      <Button size="lg">
                        Open my space
                        <ArrowRight
                          className="h-4 w-4 inline ml-2"
                          aria-hidden="true"
                        />
                      </Button>
                    </Link>
                    <Link href="/matches">
                      <Button variant="secondary" size="lg">
                        View my matches
                      </Button>
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <h3 className="text-[22px] font-semibold text-[#1D3B2F]">
                      Create your free patient access
                    </h3>
                    <p className="text-[14px] text-[#3F594E]">
                      Name, phone number, and a 6+ character password. No email
                      required.
                    </p>
                  </div>
                  <PatientAuthForm
                    initialMode="register"
                    allowModeSwitch
                    submitRegisterLabel="Create my free access"
                    submitLoginLabel="Sign in"
                    googleNextPath="/onboarding"
                    onSuccess={(signedIn, mode) => {
                      pushToast(
                        mode === "register"
                          ? "Your encrypted space is ready. Let's start with your case."
                          : "Welcome back.",
                        "success",
                      );
                      const dest =
                        mode === "register" && signedIn.role === "PATIENT"
                          ? "/onboarding"
                          : getDefaultHomeForUser(signedIn);
                      router.push(dest);
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        </Reveal>
      </section>

      {/* 6. COMPACT FAQ ACCORDION (Hairline-divided, no boxed stack) */}
      <section className="mx-auto w-full max-w-[820px] px-5 md:px-8 pb-16 space-y-6">
        <Reveal className="space-y-1">
          <p className="text-[12.5px] font-semibold uppercase tracking-wider text-[#A4522C]">
            Common questions
          </p>
          <h2 className="text-[26px] md:text-[30px] font-semibold text-[#1D3B2F]">
            Quick answers before you start
          </h2>
        </Reveal>

        <div className="divide-y divide-[#1D3B2F]/14 border-y border-[#1D3B2F]/14">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openFaqIdx === idx;
            return (
              <div key={item.q}>
                <button
                  type="button"
                  onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                  className="w-full flex items-center justify-between gap-4 py-4 text-left cursor-pointer hover:text-[#A4522C] transition-colors"
                >
                  <span className="text-[15.5px] md:text-[16px] font-semibold text-[#1D3B2F]">
                    {item.q}
                  </span>
                  <motion.span
                    animate={{ rotate: isOpen ? 180 : 0 }}
                    transition={reduced ? { duration: 0 } : SNAPPY_SPRING}
                    className="shrink-0 text-[#3F594E]"
                  >
                    <ChevronDown className="h-5 w-5" aria-hidden="true" />
                  </motion.span>
                </button>
                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      key="content"
                      initial={reduced ? false : { height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={
                        reduced ? { opacity: 0 } : { height: 0, opacity: 0 }
                      }
                      transition={reduced ? { duration: 0 } : SMOOTH_SPRING}
                      className="overflow-hidden"
                    >
                      <p className="pb-4 text-[15px] leading-relaxed text-[#3F594E]">
                        {item.a}
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </section>

      {/* 7. CLEAN EDITORIAL FOOTER — Single horizontal row of social links, zero pill bloat */}
      <footer
        ref={footerRef}
        className="mt-auto border-t border-[#1D3B2F]/12 bg-[#1D3B2F] text-[#F3ECE1] pb-20 md:pb-10"
      >
        <div className="mx-auto max-w-[1160px] px-5 md:px-8 py-10 md:py-12 flex flex-col gap-8">
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-6">
            <div className="space-y-2 max-w-sm">
              <img
                src="/brand/logo-dark.svg"
                alt="select your clinic"
                className="h-6 w-auto"
              />
              <p className="text-[14px] text-[#F3ECE1]/75">
                Choice, made clear. Audited dental clinics, transparent care
                details, and encrypted patient privacy.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-6 sm:gap-12 text-[14px]">
              <div className="space-y-2">
                <p className="text-[11.5px] font-semibold uppercase tracking-wider text-[#E89A73]">
                  Contact
                </p>
                <a
                  href="mailto:info@selectyourclinic.com"
                  className="block text-[#F3ECE1]/90 hover:text-[#F3ECE1] underline underline-offset-4"
                >
                  info@selectyourclinic.com
                </a>
              </div>

              <div className="space-y-2">
                <p className="text-[11.5px] font-semibold uppercase tracking-wider text-[#E89A73]">
                  Social
                </p>
                <div className="flex flex-nowrap items-center justify-start sm:justify-start gap-3 text-xs sm:gap-5 sm:text-sm whitespace-nowrap">
                  {SOCIAL_LINKS.map((social) => (
                    <a
                      key={social.name}
                      href={social.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`SelectYourClinic on ${social.name}`}
                      className="text-[#F3ECE1]/85 hover:text-[#F3ECE1] transition-colors"
                    >
                      {social.name}
                    </a>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pt-6 border-t border-[#F3ECE1]/14 text-[13px] text-[#F3ECE1]/65">
            <span>© {new Date().getFullYear()} SelectYourClinic</span>
            <div className="flex flex-wrap items-center gap-5">
              <Link
                href="/privacy"
                className="hover:text-[#F3ECE1] transition-colors"
              >
                Privacy Policy
              </Link>
              <Link
                href="/security"
                className="hover:text-[#F3ECE1] transition-colors"
              >
                Security
              </Link>
              <Link
                href="/cookies"
                className="hover:text-[#F3ECE1] transition-colors"
              >
                Cookies
              </Link>
              <Link
                href="/login"
                className="hover:text-[#F3ECE1] transition-colors"
              >
                Sign in
              </Link>
            </div>
          </div>
        </div>
      </footer>

      {/* 8. DOCKED MOBILE BOTTOM BAR ONLY (Solid Ivory backdrop + 1px top border, never slices over content) */}
      <AnimatePresence>
        {hasScrolled && !formInView && !footerInView && (
          <motion.div
            initial={reduced ? false : { opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: 24 }}
            transition={reduced ? { duration: 0 } : SNAPPY_SPRING}
            className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-[#1D3B2F]/14 bg-[#F3ECE1]/95 backdrop-blur-sm px-4 py-3 safe-bottom-pad"
          >
            {isAuthenticated ? (
              <Link href="/discover" className="block w-full">
                <Button fullWidth size="md">
                  Open my space
                  <ArrowRight className="h-4 w-4 inline ml-1.5" aria-hidden="true" />
                </Button>
              </Link>
            ) : (
              <Button fullWidth size="md" onClick={scrollToForm}>
                Start your free case
                <ArrowDown className="h-4 w-4 inline ml-1.5" aria-hidden="true" />
              </Button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
