import React from "react";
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

export default async function LandingPage() {
  const allClinics = await fetchVerifiedClinics();
  const clinicsWithLogos = allClinics.filter((c) => Boolean(c.logoUrl));

  return (
    <AppShell hideHeader hideMobileBottomNav>
      <LandingExperience clinicsWithLogos={clinicsWithLogos} />
    </AppShell>
  );
}
