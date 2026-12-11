import React from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Lock,
  MessageCircleHeart,
  ShieldCheck,
  SlidersHorizontal,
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
  treatments: Array<{
    treatmentId: string;
    treatmentSlug: string;
    treatmentName: string;
    priceMinEur: number;
    priceMaxEur: number;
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
      {/* Hero Split Section */}
      <section className="mx-auto max-w-[1280px] px-4 md:px-8 pt-8 md:pt-12 pb-10 md:pb-14">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* Left Editorial Column */}
          <div className="lg:col-span-7 space-y-6">
            <div className="flex items-center gap-3">
              <div className="h-11 w-11 rounded-2xl overflow-hidden border border-[#1D3B2F]/15 bg-[#F3ECE1] shrink-0">
                <VideoPlayer
                  mp4Src="/media/logo-animation.mp4"
                  webmSrc="/media/logo-animation.webm"
                  posterSrc="/media/logo-animation.poster.webp"
                  ariaLabel="Select Your Clinic animated emblem"
                />
              </div>
              <Badge tone="verified">100% free for patients</Badge>
            </div>

            <h1 className="text-[38px] sm:text-[50px] lg:text-[62px] font-semibold leading-[1.05] tracking-[-0.02em] text-[#1D3B2F]">
              Find the right clinic for{" "}
              <span className="font-editorial-italic text-[#C4693F] text-[1.08em]">
                you
              </span>
              <span className="text-[#C4693F]">.</span>
            </h1>

            <p className="max-w-xl text-[18px] md:text-[20px] leading-[1.5] text-[#3F594E]">
              Compare verified dental clinics side by side — indicative pricing,
              how long you stay, visits required, and remote aftercare at home.
              Choice, made clear.
            </p>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
              <a href="#concierge" className="sm:w-auto">
                <Button fullWidth size="lg">
                  Ask SelectYourClinic now
                </Button>
              </a>
              <Link href="/guide" className="sm:w-auto">
                <Button fullWidth variant="secondary" size="lg">
                  Talk to a Patient Guide
                </Button>
              </Link>
            </div>

            <p className="text-[14px] text-[#3F594E] flex items-center gap-2">
              <Lock className="h-4 w-4 text-[#1D3B2F] shrink-0" aria-hidden="true" />
              <span>
                Your photos &amp; X-rays stay encrypted and are shared only with
                clinics you explicitly choose.
              </span>
            </p>
          </div>

          {/* Right Framed 9:16 Product Video */}
          <div className="lg:col-span-5 flex justify-center">
            <div className="relative w-full max-w-[290px] sm:max-w-[310px] rounded-[2.25rem] border-[6px] border-[#1D3B2F] bg-[#F3ECE1] shadow-xl overflow-hidden">
              <div className="aspect-[9/16] w-full">
                <VideoPlayer
                  mp4Src="/media/marketing-video.mp4"
                  webmSrc="/media/marketing-video.webm"
                  posterSrc="/media/marketing-video.poster.webp"
                  ariaLabel="Select Your Clinic mobile walkthrough"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Reassuring Partner Clinics Logo Strip (100% loaded dynamically from MinIO) */}
      {clinicsWithLogos.length > 0 && (
        <section
          aria-label="Verified partner clinics"
          className="border-y border-[#1D3B2F]/12 bg-[#FFFDF8]/75"
        >
          <div className="mx-auto max-w-[1280px] px-4 md:px-8 py-6 space-y-3">
            <p className="text-[13px] font-semibold uppercase tracking-wider text-[#3F594E]">
              Verified partner clinics ({clinicsWithLogos.length})
            </p>
            <div className="flex flex-wrap items-center gap-3">
              {clinicsWithLogos.map((c) => (
                <a
                  key={c.id}
                  href="#concierge"
                  className="inline-flex items-center gap-2.5 rounded-2xl border border-[#1D3B2F]/10 bg-[#FFFDF8] pr-3.5 pl-1.5 py-1.5 hover:border-[#1D3B2F]/35 transition-colors"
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
                </a>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Organic Conversational Concierge (Zero-Friction Entry directly on /) */}
      <section
        id="concierge"
        className="mx-auto max-w-[1280px] px-4 md:px-8 py-12 md:py-16"
      >
        <ConciergeWorkspace />
      </section>

      {/* Three Clear Guarantees */}
      <section className="border-y border-[#1D3B2F]/12 bg-[#FFFDF8]">
        <div className="mx-auto max-w-[1280px] px-4 md:px-8 py-12 grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="space-y-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#DDE6DB] text-[#1D3B2F]">
              <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="text-[20px] font-semibold">
              Explainable clinical matching
            </h2>
            <p className="text-[16px] text-[#3F594E]">
              Every recommendation shows why it fits your needs. Paid partner
              visibility never overrides clinical suitability.
            </p>
          </div>

          <div className="space-y-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#DDE6DB] text-[#1D3B2F]">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="text-[20px] font-semibold">
              Verified clinics &amp; revocable consent
            </h2>
            <p className="text-[16px] text-[#3F594E]">
              Metadata (EXIF/GPS) is stripped automatically from uploads. Grant
              or revoke clinic file access in one click.
            </p>
          </div>

          <div className="space-y-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#DDE6DB] text-[#1D3B2F]">
              <MessageCircleHeart className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="text-[20px] font-semibold">
              A real person when you prefer to talk
            </h2>
            <p className="text-[16px] text-[#3F594E]">
              Multilingual Patient Guides help you compare options or figure out
              what you need — at zero cost.
            </p>
          </div>
        </div>
      </section>

      {/* Live Verified Clinics Catalog (from PostgreSQL API + MinIO Logos) */}
      <section className="mx-auto max-w-[1280px] px-4 md:px-8 py-12 md:py-16 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <h2 className="text-[28px] md:text-[34px] font-semibold leading-[1.2] text-[#1D3B2F]">
              Verified clinics on Select{" "}
              <span className="font-editorial-italic text-[#C4693F]">your</span>{" "}
              clinic<span className="text-[#C4693F]">.</span>
            </h2>
            <p className="text-[16px] text-[#3F594E]">
              Treatment prices are indicative starting ranges and confirmed
              directly by each clinic.
            </p>
          </div>
          <Link href="/onboarding">
            <Button variant="secondary" size="md">
              Match via 4-step quiz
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
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <ClinicLogo
                        logoUrl={clinic.logoUrl}
                        logoSurfaceTone={clinic.logoSurfaceTone}
                        clinicName={clinic.name}
                        size="md"
                      />
                      <div className="min-w-0">
                        <h3 className="text-[20px] font-semibold text-[#1D3B2F] truncate">
                          {clinic.name}
                        </h3>
                        <p className="text-[14px] text-[#3F594E]">
                          {clinic.district}, {clinic.city}
                        </p>
                      </div>
                    </div>
                    {primaryTx && (
                      <div className="text-right shrink-0">
                        <span className="block text-[12px] text-[#3F594E]">
                          from
                        </span>
                        <span className="tabular-price text-[22px] font-extrabold text-[#1D3B2F]">
                          €{primaryTx.priceMinEur.toLocaleString("en-US")}
                        </span>
                      </div>
                    )}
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

                <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[#1D3B2F]/10">
                  <Badge tone="verified">Verified</Badge>
                  {clinic.languagesSpoken.slice(0, 3).map((lang) => (
                    <Badge key={lang} tone="neutral">
                      {lang.toUpperCase()}
                    </Badge>
                  ))}
                </div>
              </Card>
            );
          })}
        </div>
      </section>

      {/* Dark Evergreen Closing CTA Band */}
      <section className="mx-auto max-w-[1280px] px-4 md:px-8 pb-12">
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
                Start naturally in a conversation above, answer 4 optional
                questions, or speak directly with a human Patient Guide.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 shrink-0">
              <a href="#concierge">
                <Button variant="terracotta" size="lg">
                  Explore via conversation
                </Button>
              </a>
              <Link href="/onboarding">
                <Button variant="secondary" size="lg">
                  4-step quiz
                </Button>
              </Link>
            </div>
          </div>
        </Card>
      </section>
    </AppShell>
  );
}
