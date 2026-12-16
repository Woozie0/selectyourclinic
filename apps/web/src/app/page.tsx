import React from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Compass,
  HeartHandshake,
  Lock,
  MessageCircleHeart,
  ShieldCheck,
  Unlock,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { ConciergeWorkspace } from "@/components/ConciergeWorkspace";
import {
  Badge,
  Button,
  Card,
  ClinicLogo,
  VideoPlayer,
} from "@/design-system";

export const dynamic = "force-dynamic";

interface PublicClinic {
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

async function fetchVerifiedClinics(): Promise<PublicClinic[]> {
  const apiOrigin = (
    process.env.API_INTERNAL_URL ||
    process.env.API_INTERNAL_ORIGIN ||
    "http://127.0.0.1:3001"
  ).replace(/\/+$/, "");
  try {
    const res = await fetch(`${apiOrigin}/api/v1/clinics/`, {
      cache: "no-store",
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { items?: PublicClinic[] };
    return json.items ?? [];
  } catch {
    return [];
  }
}

export default async function LandingPage() {
  const allClinics = await fetchVerifiedClinics();
  const clinicsWithLogos = allClinics.filter((c) => Boolean(c.logoUrl));
  const showcaseClinics =
    clinicsWithLogos.length >= 3 ? clinicsWithLogos : allClinics;

  return (
    <AppShell>
      {/* Hero Split Section — Editorial, calm, zero prices, zero login pressure */}
      <section className="mx-auto max-w-[1280px] px-4 md:px-8 pt-8 md:pt-14 pb-10 md:pb-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* Left Editorial Column */}
          <div className="lg:col-span-7 space-y-6">
            <div className="flex flex-wrap items-center gap-3">
              <div className="h-11 w-11 rounded-2xl overflow-hidden border border-[#1D3B2F]/15 bg-[#F3ECE1] shrink-0">
                <VideoPlayer
                  mp4Src="/media/logo-animation.mp4"
                  webmSrc="/media/logo-animation.webm"
                  posterSrc="/media/logo-animation.poster.webp"
                  ariaLabel="Select Your Clinic animated emblem"
                />
              </div>
              <Badge tone="verified">100% free for patients</Badge>
              <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#A4522C]">
                <span className="h-2 w-2 rounded-full bg-[#C4693F]" aria-hidden="true" />
                Choice, made clear.
              </span>
            </div>

            <h1 className="text-[38px] sm:text-[52px] lg:text-[62px] font-semibold leading-[1.04] tracking-[-0.02em] text-[#1D3B2F]">
              Find the right clinic for{" "}
              <span className="font-editorial-italic text-[#C4693F] text-[1.08em]">
                you
              </span>
              <span className="text-[#C4693F]">.</span>
            </h1>

            <p className="max-w-xl text-[18px] md:text-[20px] leading-[1.52] text-[#3F594E]">
              Explore verified dental clinics freely — stay length, visits
              required, languages spoken, and remote aftercare. Match with the
              clinics that fit you to unlock pricing and message them directly.
            </p>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
              <a href="#concierge" className="sm:w-auto">
                <Button fullWidth size="lg">
                  Describe what I need
                  <ArrowRight className="h-4 w-4 inline ml-2" aria-hidden="true" />
                </Button>
              </a>
              <Link href="/discover" className="sm:w-auto">
                <Button fullWidth variant="secondary" size="lg">
                  Explore clinics freely
                </Button>
              </Link>
            </div>

            <p className="text-[14px] text-[#3F594E] flex items-center gap-2">
              <Lock className="h-4 w-4 text-[#1D3B2F] shrink-0" aria-hidden="true" />
              <span>
                No account required to explore · Your medical files stay
                encrypted and under your control.
              </span>
            </p>
          </div>

          {/* Right Framed 9:16 Product Video */}
          <div className="lg:col-span-5 flex justify-center">
            <div className="relative w-full max-w-[285px] sm:max-w-[310px] rounded-[2.25rem] border-[6px] border-[#1D3B2F] bg-[#F3ECE1] shadow-xl overflow-hidden">
              <div className="aspect-[9/16] w-full">
                <VideoPlayer
                  mp4Src="/media/marketing-video.mp4"
                  webmSrc="/media/marketing-video.webm"
                  posterSrc="/media/marketing-video.poster.webp"
                  ariaLabel="Select Your Clinic mobile preview"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Partner Clinics Trust Strip — all 12 real logos from MinIO */}
      {clinicsWithLogos.length > 0 && (
        <section
          aria-label="Verified partner clinics"
          className="border-y border-[#1D3B2F]/12 bg-[#FFFDF8]/80"
        >
          <div className="mx-auto max-w-[1280px] px-4 md:px-8 py-7 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px] font-semibold uppercase tracking-wider text-[#3F594E]">
                Verified partner clinics ({clinicsWithLogos.length})
              </p>
              <span className="text-[13px] text-[#3F594E]">
                Audited accreditations · Verified post-op aftercare
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {clinicsWithLogos.map((c) => (
                <a
                  key={c.id}
                  href="#concierge"
                  className="inline-flex items-center gap-2.5 rounded-2xl border border-[#1D3B2F]/10 bg-[#FFFDF8] px-2.5 py-2 hover:border-[#1D3B2F]/35 transition-colors min-w-0"
                >
                  <ClinicLogo
                    logoUrl={c.logoUrl}
                    logoSurfaceTone={c.logoSurfaceTone}
                    clinicName={c.name}
                    size="sm"
                  />
                  <span className="text-[13px] font-semibold text-[#1D3B2F] truncate">
                    {c.name}
                  </span>
                </a>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* 3-Step Visual Journey */}
      <section className="mx-auto max-w-[1280px] px-4 md:px-8 pt-12 md:pt-16 pb-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <Card surface="warm-white" className="p-6 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#DDE6DB] text-[#1D3B2F]">
                <Compass className="h-5 w-5" aria-hidden="true" />
              </div>
              <span className="text-[13px] font-bold text-[#A4522C] tabular-price">
                01
              </span>
            </div>
            <h2 className="text-[20px] font-semibold text-[#1D3B2F]">
              Explore freely
            </h2>
            <p className="text-[15px] leading-relaxed text-[#3F594E]">
              Describe what you need in a single sentence or browse verified
              clinics with zero sign-up pressure.
            </p>
          </Card>

          <Card surface="warm-white" className="p-6 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#DDE6DB] text-[#1D3B2F]">
                <HeartHandshake className="h-5 w-5" aria-hidden="true" />
              </div>
              <span className="text-[13px] font-bold text-[#A4522C] tabular-price">
                02
              </span>
            </div>
            <h2 className="text-[20px] font-semibold text-[#1D3B2F]">
              Match on your criteria
            </h2>
            <p className="text-[15px] leading-relaxed text-[#3F594E]">
              Every clinic clearly explains why it fits what you told us: stay
              duration, languages, accreditations, and remote aftercare.
            </p>
          </Card>

          <Card surface="warm-white" className="p-6 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#DDE6DB] text-[#1D3B2F]">
                <Unlock className="h-5 w-5" aria-hidden="true" />
              </div>
              <span className="text-[13px] font-bold text-[#A4522C] tabular-price">
                03
              </span>
            </div>
            <h2 className="text-[20px] font-semibold text-[#1D3B2F]">
              Unlock pricing &amp; connect
            </h2>
            <p className="text-[15px] leading-relaxed text-[#3F594E]">
              The moment you match with a clinic, its indicative price ranges
              unlock and encrypted messaging opens — 100% free.
            </p>
          </Card>
        </div>
      </section>

      {/* Organic Conversational Concierge (Zero-Friction Entry directly on /) */}
      <section
        id="concierge"
        className="mx-auto max-w-[1280px] px-4 md:px-8 py-10 md:py-14"
      >
        <ConciergeWorkspace />
      </section>

      {/* Live Verified Clinics Showcase (Zero Prices Pre-Match) */}
      <section className="mx-auto max-w-[1280px] px-4 md:px-8 py-10 md:py-14 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <h2 className="text-[28px] md:text-[34px] font-semibold leading-[1.2] text-[#1D3B2F]">
              Verified clinics on Select{" "}
              <span className="font-editorial-italic text-[#C4693F]">your</span>{" "}
              clinic<span className="text-[#C4693F]">.</span>
            </h2>
            <p className="text-[16px] text-[#3F594E]">
              Compare clinical quality, stay length, and remote aftercare.
              Pricing unlocks as soon as you match.
            </p>
          </div>
          <Link href="/discover">
            <Button variant="secondary" size="md">
              Explore all clinics
            </Button>
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {showcaseClinics.slice(0, 6).map((clinic, idx) => {
            const primaryTx = clinic.treatments[0];
            return (
              <Card
                key={clinic.id}
                surface="warm-white"
                bestFitBadge={idx === 0}
                className="p-6 flex flex-col justify-between gap-5"
              >
                <div className="space-y-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <ClinicLogo
                        logoUrl={clinic.logoUrl}
                        logoSurfaceTone={clinic.logoSurfaceTone}
                        clinicName={clinic.name}
                        size="md"
                      />
                      <div className="min-w-0">
                        <h3 className="text-[19px] font-semibold text-[#1D3B2F] truncate">
                          {clinic.name}
                        </h3>
                        <p className="text-[14px] text-[#3F594E]">
                          {clinic.district}, {clinic.city}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="inline-flex items-center gap-1.5 rounded-full border border-[#C4693F]/30 bg-[#F3ECE1] px-3 py-1 text-[12px] font-semibold text-[#A4522C]">
                    <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>Pricing unlocked after match</span>
                  </div>

                  {primaryTx && (
                    <div className="text-[15px] text-[#1D3B2F] space-y-1">
                      <p className="font-medium">{primaryTx.treatmentName}</p>
                      <p className="text-[#3F594E]">
                        {primaryTx.stayDaysMin}–{primaryTx.stayDaysMax} days ·{" "}
                        {primaryTx.visitsCount} visits
                      </p>
                    </div>
                  )}

                  <p className="text-[14px] text-[#3F594E] flex items-start gap-1.5">
                    <CheckCircle2
                      className="h-4 w-4 text-[#1D3B2F] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{clinic.aftercarePolicy}</span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#1D3B2F]/10">
                  <div className="flex flex-wrap gap-1.5">
                    <Badge tone="verified">Verified</Badge>
                    {clinic.languagesSpoken.slice(0, 3).map((lang) => (
                      <Badge key={lang} tone="neutral">
                        {lang.toUpperCase()}
                      </Badge>
                    ))}
                  </div>
                  <Link
                    href="/discover"
                    className="text-[13px] font-semibold text-[#A4522C] hover:underline underline-offset-4"
                  >
                    View →
                  </Link>
                </div>
              </Card>
            );
          })}
        </div>
      </section>

      {/* Reassurance Strip */}
      <section className="border-y border-[#1D3B2F]/12 bg-[#FFFDF8]">
        <div className="mx-auto max-w-[1280px] px-4 md:px-8 py-10 grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="flex items-start gap-3.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#DDE6DB] text-[#1D3B2F] shrink-0">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h2 className="text-[18px] font-semibold text-[#1D3B2F]">
                Medical privacy &amp; revocable consent
              </h2>
              <p className="text-[15px] text-[#3F594E]">
                EXIF/GPS metadata is stripped automatically from every photo.
                You decide in one click which clinic can view your records.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#DDE6DB] text-[#1D3B2F] shrink-0">
              <MessageCircleHeart className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h2 className="text-[18px] font-semibold text-[#1D3B2F]">
                A human Patient Guide whenever you’re unsure
              </h2>
              <p className="text-[15px] text-[#3F594E]">
                A multilingual advisor helps you compare options clearly and for
                free, with zero sales pressure.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Dark Evergreen Closing CTA Band */}
      <section className="mx-auto max-w-[1280px] px-4 md:px-8 py-12">
        <Card surface="evergreen" className="p-8 md:p-12">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="space-y-2 max-w-xl">
              <h2 className="text-[28px] md:text-[36px] font-semibold leading-tight text-[#F3ECE1]">
                Take{" "}
                <span className="font-editorial-italic text-[#E89A73]">
                  your
                </span>{" "}
                time<span className="text-[#E89A73]">.</span>
              </h2>
              <p className="text-[17px] text-[#F3ECE1]/85">
                Start with a single sentence above, explore clinics freely, or
                speak with a Patient Guide.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 shrink-0">
              <a href="#concierge">
                <Button variant="terracotta" size="lg">
                  Explore by conversation
                </Button>
              </a>
              <Link href="/discover">
                <Button variant="secondary" size="lg">
                  Browse clinics
                </Button>
              </Link>
            </div>
          </div>
        </Card>
      </section>
    </AppShell>
  );
}
