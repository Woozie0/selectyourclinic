"use client";

import React, { useEffect, useState } from "react";
import {
  Building2,
  CreditCard,
  LayoutDashboard,
  Users,
} from "lucide-react";
import { PortalShell, type PortalClinicBanner } from "@/components/PortalShell";
import { RequireRoleAuth } from "@/components/RequireRoleAuth";
import { apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import type { LogoSurfaceTone } from "@syc/shared-types";

export interface ClinicPortalProfile {
  id: string;
  slug: string;
  name: string;
  legalName: string;
  countryCode: string;
  city: string;
  district: string;
  verificationStatus: "PENDING" | "VERIFIED" | "SUSPENDED";
  languagesSpoken: string[];
  aftercarePolicy: string;
  logoUrl: string | null;
  logoSurfaceTone: LogoSurfaceTone;
}

const CLINIC_NAV = [
  { href: "/clinic-portal", label: "Overview", icon: LayoutDashboard, exact: true },
  { href: "/clinic-portal/matches", label: "Matched Leads", icon: Users },
  { href: "/clinic-portal/billing", label: "Billing", icon: CreditCard },
  { href: "/clinic-portal/profile", label: "Clinic & FAQ", icon: Building2 },
];

export function ClinicPortalShell({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <RequireRoleAuth allowedRoles={["CLINIC_ADMIN", "CLINIC_STAFF"]}>
      <ClinicPortalShellInner>{children}</ClinicPortalShellInner>
    </RequireRoleAuth>
  );
}

function ClinicPortalShellInner({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user } = useAuth();
  const [banner, setBanner] = useState<PortalClinicBanner | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const prof = await apiRequest<ClinicPortalProfile>(
          "/api/v1/clinic-portal/profile",
        );
        if (!active) return;
        setBanner({
          name: prof.name,
          city: `${prof.district}, ${prof.city}`,
          verificationStatus: prof.verificationStatus,
          logoUrl: prof.logoUrl,
          logoSurfaceTone: prof.logoSurfaceTone,
        });
      } catch {
        // Handled per-page
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const roleLabel =
    user?.role === "CLINIC_ADMIN" ? "Clinic Admin" : "Clinic Staff";

  return (
    <PortalShell
      portalLabel="Clinic B2B Portal"
      roleLabel={roleLabel}
      navItems={CLINIC_NAV}
      clinicBanner={banner}
    >
      {children}
    </PortalShell>
  );
}
