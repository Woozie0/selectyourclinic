import React from "react";
import { headers } from "next/headers";
import { AppShell } from "@/components/AppShell";
import {
  LandingExperience,
  type LandingPublicClinic,
} from "@/components/LandingExperience";

export const dynamic = "force-dynamic";

async function fetchVerifiedClinics(): Promise<LandingPublicClinic[]> {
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
    const json = (await res.json()) as { items?: LandingPublicClinic[] };
    return json.items ?? [];
  } catch {
    return [];
  }
}

function buildStructuredData() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": "https://selectyourclinic.com/#organization",
        name: "SelectYourClinic",
        alternateName: ["Select Your Clinic", "SYC"],
        url: "https://selectyourclinic.com",
        logo: "https://selectyourclinic.com/icon-512.png",
        email: "info@selectyourclinic.com",
        sameAs: [
          "https://www.instagram.com/select_yourclinic",
          "https://tiktok.com/@selectyourclinic",
          "https://www.facebook.com/profile.php?id=61574788304817",
          "https://pinterest.com/selectyourclinic",
          "https://youtube.com/@selectyourclinic",
        ],
        contactPoint: {
          "@type": "ContactPoint",
          email: "info@selectyourclinic.com",
          contactType: "customer support",
          availableLanguage: ["English", "French", "German", "Turkish"],
        },
      },
      {
        "@type": "WebSite",
        "@id": "https://selectyourclinic.com/#website",
        url: "https://selectyourclinic.com",
        name: "SelectYourClinic",
        description:
          "Compare audited dental clinics by stay length, visits, languages, and remote aftercare — personalized pricing revealed after your consultation.",
        publisher: {
          "@id": "https://selectyourclinic.com/#organization",
        },
      },
      {
        "@type": "MedicalWebPage",
        "@id": "https://selectyourclinic.com/#webpage",
        url: "https://selectyourclinic.com/",
        name: "SelectYourClinic — Find the Right Dental Clinic for You",
        about: {
          "@type": "MedicalSpecialty",
          name: "Dentistry",
        },
        isPartOf: {
          "@id": "https://selectyourclinic.com/#website",
        },
        publisher: {
          "@id": "https://selectyourclinic.com/#organization",
        },
      },
      {
        "@type": "FAQPage",
        "@id": "https://selectyourclinic.com/#faq",
        mainEntity: [
          {
            "@type": "Question",
            name: "Is SelectYourClinic really 100% free for patients?",
            acceptedAnswer: {
              "@type": "Answer",
              text: "Yes — always. Patients never pay to match with verified clinics, receive personalized pricing, message clinics, or speak with a human Patient Guide. Verified partner clinics fund the platform.",
            },
          },
          {
            "@type": "Question",
            name: "Why do I create a free space to unlock the full experience?",
            acceptedAnswer: {
              "@type": "Answer",
              text: "Your private patient space protects your personal preferences, keeps your medical photos encrypted under your own key, and lets you match with clinics to complete your consultation and receive transparent personalized pricing.",
            },
          },
          {
            "@type": "Question",
            name: "Can a clinic pay to rank first even if it doesn't fit my needs?",
            acceptedAnswer: {
              "@type": "Answer",
              text: "Never. Suitability is calculated strictly from your clinical needs, language, stay window, and aftercare requirements. Partner visibility boosts are hard-capped and blocked for poor fits.",
            },
          },
          {
            "@type": "Question",
            name: "How are my dental photos and medical records protected?",
            acceptedAnswer: {
              "@type": "Answer",
              text: "Every photo or panoramic X-ray is re-encoded to strip 100% of EXIF/GPS metadata and stored in an isolated encrypted vault. Clinics see nothing until you explicitly grant access.",
            },
          },
        ],
      },
    ],
  };
}

export default async function LandingPage() {
  const [allClinics, reqHeaders] = await Promise.all([
    fetchVerifiedClinics(),
    headers(),
  ]);
  const nonce = reqHeaders.get("x-nonce") ?? undefined;
  const clinicsWithLogos = allClinics.filter((c) => Boolean(c.logoUrl));
  const structuredData = buildStructuredData();

  return (
    <AppShell hideHeader hideMobileBottomNav>
      <script
        type="application/ld+json"
        nonce={nonce}
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />
      <LandingExperience clinicsWithLogos={clinicsWithLogos} />
    </AppShell>
  );
}
