"use client";

import React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, ShieldCheck, type LucideIcon } from "lucide-react";
import { ClinicLogo } from "@/design-system";
import type { LogoSurfaceTone } from "@syc/shared-types";
import { useAuth } from "@/lib/auth-context";

export interface PortalNavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  exact?: boolean;
}

export interface PortalClinicBanner {
  name: string;
  city: string;
  verificationStatus: "PENDING" | "VERIFIED" | "SUSPENDED";
  logoUrl?: string | null;
  logoSurfaceTone?: LogoSurfaceTone;
}

export function PortalShell({
  portalLabel,
  roleLabel,
  navItems,
  clinicBanner,
  children,
}: {
  portalLabel: string;
  roleLabel: string;
  navItems: PortalNavItem[];
  clinicBanner?: PortalClinicBanner | null;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { logout } = useAuth();

  function isActive(item: PortalNavItem): boolean {
    if (item.exact) return pathname === item.href;
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  }

  async function handleLogout() {
    await logout();
    router.push("/login");
  }

  const gridColsClass =
    navItems.length === 1
      ? "grid-cols-1"
      : navItems.length === 2
        ? "grid-cols-2"
        : navItems.length === 3
          ? "grid-cols-3"
          : "grid-cols-4";

  return (
    <div className="min-h-dvh bg-[#F3ECE1] text-[#1D3B2F] flex flex-col lg:flex-row">
      {/* Desktop Evergreen Left Navigation Rail */}
      <aside className="hidden lg:flex lg:fixed lg:inset-y-0 lg:left-0 lg:w-[264px] lg:flex-col bg-[#1D3B2F] text-[#F3ECE1] border-r border-[#1D3B2F] z-30">
        <div className="p-6 space-y-5 border-b border-[#F3ECE1]/12">
          <Link href="/" className="inline-flex items-center">
            <img
              src="/brand/logo-dark.svg"
              alt="select your clinic"
              className="h-6 w-auto"
            />
          </Link>

          <div className="space-y-1.5">
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#E89A73]">
              {portalLabel}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-full bg-[#F3ECE1]/12 px-2.5 py-0.5 text-[12px] font-semibold text-[#F3ECE1]">
                {roleLabel}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#F3ECE1]/12 px-2.5 py-0.5 text-[11px] font-semibold text-[#C8DFD4]">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                2FA
              </span>
            </div>
          </div>

          {clinicBanner && (
            <div className="rounded-2xl bg-[#FFFDF8] text-[#1D3B2F] p-3.5 space-y-2.5">
              <ClinicLogo
                clinicName={clinicBanner.name}
                logoUrl={clinicBanner.logoUrl}
                logoSurfaceTone={clinicBanner.logoSurfaceTone ?? "LIGHT"}
                size="sm"
              />
              <div>
                <p className="text-[14px] font-semibold leading-snug text-[#1D3B2F]">
                  {clinicBanner.name}
                </p>
                <p className="text-[12px] text-[#3F594E]">
                  {clinicBanner.city} · {clinicBanner.verificationStatus}
                </p>
              </div>
            </div>
          )}
        </div>

        <nav aria-label="Workspace navigation" className="flex-1 p-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isActive(item);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={[
                  "flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-[15px] font-semibold transition-colors",
                  active
                    ? "bg-[#F3ECE1] text-[#1D3B2F]"
                    : "text-[#F3ECE1]/85 hover:bg-[#F3ECE1]/10 hover:text-[#F3ECE1]",
                ].join(" ")}
              >
                <Icon
                  className={[
                    "h-4.5 w-4.5 shrink-0",
                    active ? "text-[#C4693F]" : "text-[#E89A73]",
                  ].join(" ")}
                  aria-hidden="true"
                />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#F3ECE1]/12">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 rounded-full border border-[#F3ECE1]/25 px-4 py-2.5 text-[14px] font-semibold text-[#F3ECE1] hover:bg-[#F3ECE1]/10 transition-colors"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Compact Header (< lg) */}
      <header className="sticky top-0 z-30 lg:hidden bg-[#1D3B2F] text-[#F3ECE1] border-b border-[#F3ECE1]/15 safe-top-pad">
        <div className="flex h-14 items-center justify-between px-4 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link href="/" className="shrink-0">
              <img
                src="/brand/symbol-dark.svg"
                alt="select your clinic"
                className="h-6 w-6"
              />
            </Link>
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#E89A73] truncate">
                {portalLabel}
              </p>
              <p className="text-[13px] font-semibold truncate text-[#F3ECE1]">
                {clinicBanner ? clinicBanner.name : roleLabel}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="inline-flex items-center gap-1 rounded-full bg-[#F3ECE1]/12 px-2 py-1 text-[11px] font-semibold text-[#C8DFD4]">
              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
              2FA
            </span>
            <button
              type="button"
              onClick={handleLogout}
              aria-label="Sign out"
              className="inline-flex items-center justify-center rounded-full border border-[#F3ECE1]/25 h-9 w-9 text-[#F3ECE1] hover:bg-[#F3ECE1]/10"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Canvas */}
      <main className="flex-1 w-full lg:pl-[264px] pb-24 lg:pb-12">
        <div className="mx-auto max-w-[1120px] px-4 py-6 md:px-8 md:py-8">
          {children}
        </div>
      </main>

      {/* Mobile Bottom Navigation Bar */}
      {navItems.length > 0 && (
        <nav
          aria-label="Mobile workspace navigation"
          className="fixed bottom-0 inset-x-0 z-40 lg:hidden bg-[#FFFDF8]/95 backdrop-blur-sm border-t border-[#1D3B2F]/14 safe-bottom-pad"
        >
          <div className={`grid ${gridColsClass} gap-1 px-2 pt-1.5 pb-1`}>
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = isActive(item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={[
                    "relative flex flex-col items-center justify-center gap-0.5 rounded-2xl py-2 min-h-[50px] text-[11px] font-semibold transition-colors",
                    active ? "text-[#1D3B2F]" : "text-[#3F594E]",
                  ].join(" ")}
                >
                  <Icon className="h-4.5 w-4.5" aria-hidden="true" />
                  <span className="truncate max-w-full px-1">{item.label}</span>
                  {active && (
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-[#C4693F]"
                      aria-hidden="true"
                    />
                  )}
                </Link>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
