"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ArrowDown,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  HeartHandshake,
  Lock,
  LogIn,
  Mail,
  ShieldCheck,
  Unlock,
  UserPlus,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  ClinicLogo,
  VideoPlayer,
  useToast,
} from "@/design-system";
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
  {
    name: "Instagram",
    href: "https://www.instagram.com/select_yourclinic",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
        <rect width="20" height="20" x="2" y="2" rx="5" ry="5" />
        <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
        <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" />
      </svg>
    ),
  },
  {
    name: "TikTok",
    href: "https://tiktok.com/@selectyourclinic",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
        <path d="M9 12a4 4 0 1 0 4 4V4a5 5 0 0 0 5 5" />
      </svg>
    ),
  },
  {
    name: "Facebook",
    href: "https://www.facebook.com/profile.php?id=61574788304817",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
        <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" />
      </svg>
    ),
  },
  {
    name: "Pinterest",
    href: "https://pinterest.com/selectyourclinic",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <path d="M8 20l4-9" />
        <path d="M10.7 14c.437 1.263 1.43 2 2.55 2 2.071 0 3.75-1.554 3.75-4a5 5 0 1 0-9.7 1.7" />
      </svg>
    ),
  },
  {
    name: "YouTube",
    href: "https://youtube.com/@selectyourclinic",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
        <path d="M2.5 17a24.12 24.12 0 0 1 0-10 2 2 0 0 1 1.4-1.4 49.56 49.56 0 0 1 16.2 0A2 2 0 0 1 21.5 7a24.12 24.12 0 0 1 0 10 2 2 0 0 1-1.4 1.4 49.55 49.55 0 0 1-16.2 0A2 2 0 0 1 2.5 17" />
        <path d="m10 15 5-3-5-3z" />
      </svg>
    ),
  },
] as const;

const FAQ_ITEMS = [
  {
    q: "Is SelectYourClinic really 100% free for patients?",
    a: "Yes — always. Patients never pay to match with verified clinics, unlock pricing, message clinics, or speak with a human Patient Guide. Verified partner clinics fund the platform.",
  },
  {
    q: "Why do I create a free space to unlock the full experience?",
    a: "Your private patient space protects your personal preferences, keeps your medical photos encrypted under your own key, and lets you match with clinics to unlock transparent pricing and direct chat.",
  },
  {
    q: "Can a clinic pay to rank first even if it doesn't fit my needs?",
    a: "Never. Suitability is calculated strictly from your clinical needs, language, stay window, and aftercare requirements. Partner visibility boosts are hard-capped and blocked for poor fits.",
  },
  {
    q: "How are my dental photos and medical records protected?",
    a: "Every photo or panoramic X-ray is re-encoded to strip 100% of EXIF/GPS metadata and stored in an isolated encrypted vault. Clinics see nothing until you explicitly grant access.",
  },
];

const COMPARISON_ROWS = [
  {
    topic: "Clinic selection",
    alone: "Dozens of ads, paid rankings, and unclear clinic credentials.",
    syc: "12 audited partner clinics ranked strictly on your needs — never pay-to-win.",
  },
  {
    topic: "Pricing clarity",
    alone: "Confusing bait prices before anyone explains visits or aftercare.",
    syc: "Compare clinical quality & aftercare first; personalized pricing is revealed only after your consultation.",
  },
  {
    topic: "Medical privacy",
    alone: "Sending personal X-rays & phone numbers over unencrypted chat apps.",
    syc: "Encrypted personal medical vault, automatic EXIF/GPS stripping & one-click consent.",
  },
  {
    topic: "Human support",
    alone: "Pushy commission brokers calling you nonstop.",
    syc: "Calm multilingual Patient Guides available for free whenever you want advice.",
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
      initial={reduced ? false : { opacity: 0, y: 18 }}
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
      setHasScrolled(window.scrollY > 120);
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
      {/* 1. HERO — Distraction-free introduction (no sticky top nav bar) */}
      <section className="mx-auto w-full max-w-[1200px] px-4 md:px-8 pt-6 md:pt-10 pb-12 md:pb-16">
        {/* Minimal inline brand row inside hero (not a sticky bar, zero nav distractions) */}
        <div className="flex items-center justify-between pb-8 md:pb-12">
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
              className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[14px] font-semibold text-[#1D3B2F] hover:bg-[#1D3B2F]/8 transition-colors"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              <span>Sign in</span>
            </Link>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* Left Editorial Column */}
          <div className="lg:col-span-7 space-y-6">
            <motion.div
              initial={reduced ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={
                reduced ? { duration: 0 } : { ...SMOOTH_SPRING, delay: 0.02 }
              }
              className="flex flex-wrap items-center gap-3"
            >
              <div className="h-11 w-11 rounded-2xl overflow-hidden border border-[#1D3B2F]/15 bg-[#F3ECE1] shrink-0 shadow-xs">
                <VideoPlayer
                  mp4Src="/media/logo-animation.mp4"
                  webmSrc="/media/logo-animation.webm"
                  posterSrc="/media/logo-animation.poster.webp"
                  ariaLabel="Select Your Clinic animated emblem"
                />
              </div>
              <Badge tone="verified">100% free for patients</Badge>
              <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#A4522C]">
                <span
                  className="h-2 w-2 rounded-full bg-[#C4693F] motion-safe:animate-pulse"
                  aria-hidden="true"
                />
                Choice, made clear.
              </span>
            </motion.div>

            <motion.h1
              initial={reduced ? false : { opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={
                reduced ? { duration: 0 } : { ...SMOOTH_SPRING, delay: 0.08 }
              }
              className="text-[38px] sm:text-[52px] lg:text-[62px] font-semibold leading-[1.04] tracking-[-0.025em] text-[#1D3B2F]"
            >
              Find the right dental clinic for{" "}
              <span className="font-editorial-italic text-[#C4693F] text-[1.08em]">
                you
              </span>
              <span className="text-[#C4693F]">.</span>
            </motion.h1>

            <motion.p
              initial={reduced ? false : { opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={
                reduced ? { duration: 0 } : { ...SMOOTH_SPRING, delay: 0.14 }
              }
              className="max-w-xl text-[18px] md:text-[20px] leading-[1.55] text-[#3F594E]"
            >
              SelectYourClinic connects you with{" "}
              <strong className="font-semibold text-[#1D3B2F]">
                {clinicsWithLogos.length || 12} audited dental clinics
              </strong>{" "}
              based strictly on your needs — transparent stay length, visits,
              remote aftercare, and personalized pricing revealed after your
              consultation.
            </motion.p>

            {/* Quick Scannable Trust Chips */}
            <motion.div
              initial={reduced ? false : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={
                reduced ? { duration: 0 } : { ...SMOOTH_SPRING, delay: 0.19 }
              }
              className="flex flex-wrap gap-2.5 text-[13px] font-medium text-[#1D3B2F]"
            >
              {[
                "15-second phone sign-up",
                "Zero broker calls or spam",
                "Encrypted medical vault",
              ].map((item) => (
                <span
                  key={item}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#1D3B2F]/12 bg-[#FFFDF8]/90 px-3 py-1.5"
                >
                  <Check
                    className="h-3.5 w-3.5 text-[#C4693F]"
                    aria-hidden="true"
                  />
                  <span>{item}</span>
                </span>
              ))}
            </motion.div>

            {/* Primary Action Row */}
            <motion.div
              initial={reduced ? false : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={
                reduced ? { duration: 0 } : { ...SMOOTH_SPRING, delay: 0.24 }
              }
              className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3 pt-1"
            >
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
                    Get started — it&apos;s free
                    <ArrowDown
                      className="h-4 w-4 inline ml-2"
                      aria-hidden="true"
                    />
                  </Button>
                  <Link href="/login" className="sm:w-auto">
                    <Button fullWidth variant="secondary" size="lg">
                      I already have an account
                    </Button>
                  </Link>
                </>
              )}
            </motion.div>

            <motion.p
              initial={reduced ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={
                reduced ? { duration: 0 } : { duration: 0.4, delay: 0.3 }
              }
              className="text-[14px] text-[#3F594E] flex items-center gap-2"
            >
              <Lock
                className="h-4 w-4 text-[#1D3B2F] shrink-0"
                aria-hidden="true"
              />
              <span>
                The full matching experience, clinic chat, and pricing unlock
                instantly once you sign in.
              </span>
            </motion.p>
          </div>

          {/* Right Framed 9:16 Product Video */}
          <motion.div
            initial={reduced ? false : { opacity: 0, y: 24, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={
              reduced ? { duration: 0 } : { ...SMOOTH_SPRING, delay: 0.16 }
            }
            className="lg:col-span-5 flex justify-center"
          >
            <div className="relative w-full max-w-[280px] sm:max-w-[310px]">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-4 rounded-[3rem] bg-[#DDE6DB]/55 blur-2xl -z-10"
              />
              <motion.div
                whileHover={reduced ? { y: 0 } : { y: -4 }}
                transition={SNAPPY_SPRING}
                className="relative rounded-[2.25rem] border-[6px] border-[#1D3B2F] bg-[#F3ECE1] shadow-[0_24px_60px_-20px_rgba(29,59,47,0.32)] overflow-hidden"
              >
                <div className="aspect-[9/16] w-full">
                  <VideoPlayer
                    mp4Src="/media/marketing-video.mp4"
                    webmSrc="/media/marketing-video.webm"
                    posterSrc="/media/marketing-video.poster.webp"
                    ariaLabel="Select Your Clinic mobile preview"
                  />
                </div>
              </motion.div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* 2. PARTNER CLINICS TRUST STRIP — Smooth GPU marquee */}
      {clinicsWithLogos.length > 0 && (
        <section
          aria-label="Verified partner clinics"
          className="border-y border-[#1D3B2F]/12 bg-[#FFFDF8]/85 overflow-hidden"
        >
          <div className="mx-auto max-w-[1200px] px-4 md:px-8 pt-6 pb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] font-semibold uppercase tracking-wider text-[#3F594E]">
              Verified partner clinics ({clinicsWithLogos.length})
            </p>
            <span className="text-[13px] text-[#3F594E]">
              Audited accreditations · Verified post-op aftercare
            </span>
          </div>

          <div className="syc-marquee-wrap relative py-4 overflow-hidden">
            <div className="syc-marquee-track gap-3 px-4">
              {marqueeItems.map((c, idx) => (
                <div
                  key={`${c.id}-${idx}`}
                  className="inline-flex items-center gap-2.5 rounded-2xl border border-[#1D3B2F]/10 bg-[#FFFDF8] px-3.5 py-2.5 shrink-0"
                >
                  <ClinicLogo
                    logoUrl={c.logoUrl}
                    logoSurfaceTone={c.logoSurfaceTone}
                    clinicName={c.name}
                    size="sm"
                  />
                  <span className="text-[13px] font-semibold text-[#1D3B2F] whitespace-nowrap">
                    {c.name}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="h-2" />
        </section>
      )}

      {/* 3. HOW IT WORKS — 3 Concise Steps */}
      <section className="mx-auto w-full max-w-[1200px] px-4 md:px-8 py-14 md:py-20 space-y-8">
        <Reveal className="max-w-2xl space-y-2">
          <p className="text-[13px] font-semibold uppercase tracking-wider text-[#A4522C]">
            How it works
          </p>
          <h2 className="text-[28px] md:text-[36px] font-semibold leading-[1.15] text-[#1D3B2F]">
            From first step to confirmed plan,{" "}
            <span className="font-editorial-italic text-[#C4693F]">
              without the noise
            </span>
            <span className="text-[#C4693F]">.</span>
          </h2>
        </Reveal>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {[
            {
              step: "01",
              icon: UserPlus,
              title: "Create your free space",
              body: "Sign up in 15 seconds with your name, phone number, and a 6-character password — no email required.",
            },
            {
              step: "02",
              icon: HeartHandshake,
              title: "Match on real clinical fit",
              body: "Describe what you need and compare audited clinics by stay length, visits, languages, and aftercare.",
            },
            {
              step: "03",
              icon: Unlock,
              title: "Consult & see your real price",
              body: "Chat directly, share dental photos securely, and receive your personalized visual treatment plan and confirmed price.",
            },
          ].map((item, idx) => {
            const Icon = item.icon;
            return (
              <Reveal key={item.step} delay={idx * 0.07}>
                <motion.div
                  whileHover={reduced ? { y: 0 } : { y: -4 }}
                  transition={SNAPPY_SPRING}
                  className="h-full"
                >
                  <Card
                    surface="warm-white"
                    className="h-full p-6 md:p-7 space-y-3.5 hover:border-[#1D3B2F]/30 transition-colors"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#DDE6DB] text-[#1D3B2F]">
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <span className="inline-flex items-center gap-1.5 text-[13px] font-bold text-[#A4522C] tabular-price">
                        <span
                          className="h-2 w-2 rounded-full bg-[#C4693F]"
                          aria-hidden="true"
                        />
                        {item.step}
                      </span>
                    </div>
                    <h3 className="text-[20px] font-semibold text-[#1D3B2F]">
                      {item.title}
                    </h3>
                    <p className="text-[15px] leading-relaxed text-[#3F594E]">
                      {item.body}
                    </p>
                  </Card>
                </motion.div>
              </Reveal>
            );
          })}
        </div>
      </section>

      {/* 4. WHY SELECTYOURCLINIC — Crisp Editorial Comparison */}
      <section className="border-y border-[#1D3B2F]/12 bg-[#FFFDF8]">
        <div className="mx-auto max-w-[1200px] px-4 md:px-8 py-14 md:py-18 space-y-8">
          <Reveal className="max-w-2xl space-y-2">
            <p className="text-[13px] font-semibold uppercase tracking-wider text-[#A4522C]">
              Why SelectYourClinic
            </p>
            <h2 className="text-[28px] md:text-[34px] font-semibold leading-[1.15] text-[#1D3B2F]">
              Built around patient clarity,{" "}
              <span className="font-editorial-italic text-[#C4693F]">not</span>{" "}
              sales pressure<span className="text-[#C4693F]">.</span>
            </h2>
          </Reveal>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {COMPARISON_ROWS.map((row, idx) => (
              <Reveal key={row.topic} delay={idx * 0.05}>
                <div className="h-full rounded-3xl border border-[#1D3B2F]/12 bg-[#F3ECE1]/55 p-6 space-y-3.5">
                  <p className="text-[13px] font-bold uppercase tracking-wider text-[#1D3B2F]">
                    {row.topic}
                  </p>
                  <div className="space-y-2.5 text-[15px]">
                    <div className="flex items-start gap-2.5 text-[#3F594E]">
                      <X
                        className="h-4 w-4 text-[#8C2D19] shrink-0 mt-1"
                        aria-hidden="true"
                      />
                      <span>{row.alone}</span>
                    </div>
                    <div className="flex items-start gap-2.5 text-[#1D3B2F] font-medium">
                      <CheckCircle2
                        className="h-4 w-4 text-[#1D3B2F] shrink-0 mt-1"
                        aria-hidden="true"
                      />
                      <span>{row.syc}</span>
                    </div>
                  </div>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* 5. REGISTRATION FORM — Unlock the Full Experience */}
      <section
        id="quick-register"
        ref={formSectionRef}
        className="mx-auto w-full max-w-[1200px] px-4 md:px-8 py-14 md:py-20 scroll-mt-6"
      >
        <Reveal>
          <div className="grid grid-cols-1 lg:grid-cols-12 rounded-[2rem] border border-[#1D3B2F]/15 overflow-hidden shadow-sm">
            {/* Left Evergreen Editorial Panel */}
            <div className="lg:col-span-6 bg-[#1D3B2F] text-[#F3ECE1] p-7 md:p-11 flex flex-col justify-between gap-8">
              <div className="space-y-4">
                <span className="inline-flex items-center gap-2 rounded-full bg-[#F3ECE1]/12 px-3.5 py-1 text-[13px] font-semibold text-[#E89A73]">
                  <span className="h-2 w-2 rounded-full bg-[#C4693F]" />
                  Takes 15 seconds · 100% free
                </span>
                <h2 className="text-[30px] md:text-[40px] font-semibold leading-[1.1] text-[#F3ECE1]">
                  Unlock{" "}
                  <span className="font-editorial-italic text-[#E89A73]">
                    your
                  </span>{" "}
                  full clinic experience<span className="text-[#E89A73]">.</span>
                </h2>
                <p className="text-[16px] md:text-[17px] leading-relaxed text-[#F3ECE1]/85">
                  Fill in 4 quick fields to enter SelectYourClinic — compare all
                  verified clinics, match, unlock pricing, and chat directly.
                </p>
              </div>

              <ul className="space-y-3 text-[15px] text-[#F3ECE1]/90">
                {[
                  "Personalized clinic matching with clear clinical explanations",
                  "Unlock indicative price ranges & confirmed offers on match",
                  "Direct encrypted chat with clinics & free human Patient Guides",
                  "Private medical vault with automatic EXIF/GPS stripping",
                ].map((benefit) => (
                  <li key={benefit} className="flex items-start gap-2.5">
                    <CheckCircle2
                      className="h-4 w-4 text-[#E89A73] shrink-0 mt-1"
                      aria-hidden="true"
                    />
                    <span>{benefit}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Right Warm-White Signup / Login Form */}
            <div className="lg:col-span-6 bg-[#FFFDF8] p-7 md:p-11 flex flex-col justify-center">
              {isAuthenticated ? (
                <div className="space-y-4 py-4">
                  <Badge tone="verified">Signed in</Badge>
                  <h3 className="text-[24px] font-semibold text-[#1D3B2F]">
                    Welcome back
                    {user?.firstName ? `, ${user.firstName}` : ""}
                    <span className="text-[#C4693F]">.</span>
                  </h3>
                  <p className="text-[15px] text-[#3F594E]">
                    Your encrypted patient space is active. Enter the platform
                    to explore clinics and manage your matches.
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
                <div className="space-y-5">
                  <div className="space-y-1">
                    <h3 className="text-[22px] font-semibold text-[#1D3B2F]">
                      Create your free patient access
                    </h3>
                    <p className="text-[14px] text-[#3F594E]">
                      Name, phone number, and a 6-character password — no email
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

      {/* 6. COMPACT FAQ ACCORDION (Collapsed by default for a clean page) */}
      <section className="mx-auto w-full max-w-[860px] px-4 md:px-8 pb-16 space-y-5">
        <Reveal className="text-center space-y-1.5">
          <p className="text-[13px] font-semibold uppercase tracking-wider text-[#A4522C]">
            Common questions
          </p>
          <h2 className="text-[26px] md:text-[32px] font-semibold text-[#1D3B2F]">
            Quick answers before you start
            <span className="text-[#C4693F]">.</span>
          </h2>
        </Reveal>

        <div className="space-y-2.5">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openFaqIdx === idx;
            return (
              <div
                key={item.q}
                className="rounded-2xl border border-[#1D3B2F]/14 bg-[#FFFDF8] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                  className="w-full flex items-center justify-between gap-4 px-5 py-4 text-left cursor-pointer hover:bg-[#F3ECE1]/45 transition-colors"
                >
                  <span className="text-[15px] md:text-[16px] font-semibold text-[#1D3B2F]">
                    {item.q}
                  </span>
                  <motion.span
                    animate={{ rotate: isOpen ? 180 : 0 }}
                    transition={reduced ? { duration: 0 } : SNAPPY_SPRING}
                    className="shrink-0 text-[#A4522C]"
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
                      <p className="px-5 pb-5 text-[15px] leading-relaxed text-[#3F594E]">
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

      {/* 7. EDITORIAL FOOTER WITH DIRECT SOCIAL MEDIA LINKS */}
      <footer
        ref={footerRef}
        className="mt-auto border-t border-[#1D3B2F]/12 bg-[#1D3B2F] text-[#F3ECE1] pb-24 md:pb-10"
      >
        <div className="mx-auto max-w-[1200px] px-4 md:px-8 py-10 md:py-12 flex flex-col gap-8">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-2 max-w-md">
              <img
                src="/brand/logo-dark.svg"
                alt="select your clinic"
                className="h-6 md:h-7 w-auto"
              />
              <p className="text-[14px] text-[#F3ECE1]/75">
                Choice, made clear. Audited dental clinics, transparent care
                details, and encrypted patient privacy.
              </p>
            </div>

            {/* Contact Us & Social Media */}
            <div className="flex flex-col sm:flex-row gap-6 sm:gap-10">
              <div className="space-y-2.5">
                <p className="text-[12px] font-semibold uppercase tracking-wider text-[#E89A73]">
                  Contact us
                </p>
                <a
                  href="mailto:info@selectyourclinic.com"
                  className="inline-flex items-center gap-2 rounded-full border border-[#F3ECE1]/20 bg-[#F3ECE1]/8 px-4 py-2 text-[13px] font-medium text-[#F3ECE1] hover:bg-[#C4693F] hover:border-[#C4693F] transition-colors"
                >
                  <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>info@selectyourclinic.com</span>
                </a>
              </div>

              <div className="space-y-2.5">
                <p className="text-[12px] font-semibold uppercase tracking-wider text-[#E89A73]">
                  Follow SelectYourClinic
                </p>
                <div className="flex flex-wrap items-center gap-2.5">
                  {SOCIAL_LINKS.map((social) => (
                    <a
                      key={social.name}
                      href={social.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`SelectYourClinic on ${social.name}`}
                      className="inline-flex items-center gap-2 rounded-full border border-[#F3ECE1]/20 bg-[#F3ECE1]/8 px-3.5 py-2 text-[13px] font-medium text-[#F3ECE1] hover:bg-[#C4693F] hover:border-[#C4693F] transition-colors"
                    >
                      {social.icon}
                      <span>{social.name}</span>
                    </a>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pt-6 border-t border-[#F3ECE1]/14 text-[13px] text-[#F3ECE1]/65">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#E89A73] shrink-0" aria-hidden="true" />
              <span>© {new Date().getFullYear()} SelectYourClinic. All rights reserved.</span>
            </div>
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
              <button
                type="button"
                onClick={scrollToForm}
                className="hover:text-[#F3ECE1] transition-colors cursor-pointer"
              >
                Create free access
              </button>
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

      {/* 8. STICKY FLOATING CTA BUTTON — Appears once the user starts scrolling, hides when form or footer is in view */}
      <AnimatePresence>
        {hasScrolled && !formInView && !footerInView && (
          <motion.div
            initial={reduced ? false : { opacity: 0, y: 20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.95 }}
            transition={reduced ? { duration: 0 } : SNAPPY_SPRING}
            className="fixed bottom-4 inset-x-4 md:inset-x-auto md:right-6 md:bottom-6 z-40 safe-bottom-pad pointer-events-none flex justify-center md:justify-end"
          >
            {isAuthenticated ? (
              <Link
                href="/discover"
                className="pointer-events-auto inline-flex w-full sm:w-auto items-center justify-center gap-2.5 rounded-full bg-[#1D3B2F] px-6 py-3.5 text-[15px] font-semibold text-[#F3ECE1] shadow-[0_14px_34px_-8px_rgba(29,59,47,0.55)] ring-1 ring-[#F3ECE1]/20 hover:bg-[#152D23] transition-colors min-h-[50px]"
              >
                <span
                  className="h-2 w-2 rounded-full bg-[#E89A73] motion-safe:animate-pulse"
                  aria-hidden="true"
                />
                <span>Open my space</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            ) : (
              <button
                type="button"
                onClick={scrollToForm}
                className="pointer-events-auto inline-flex w-full sm:w-auto items-center justify-center gap-2.5 rounded-full bg-[#1D3B2F] px-6 py-3.5 text-[15px] font-semibold text-[#F3ECE1] shadow-[0_14px_34px_-8px_rgba(29,59,47,0.55)] ring-1 ring-[#F3ECE1]/20 hover:bg-[#152D23] active:scale-[0.98] transition-all cursor-pointer min-h-[50px]"
              >
                <span
                  className="h-2 w-2 rounded-full bg-[#E89A73] motion-safe:animate-pulse"
                  aria-hidden="true"
                />
                <span>Get started — fill in your details</span>
                <ArrowDown className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
