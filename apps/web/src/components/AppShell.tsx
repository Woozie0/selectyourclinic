"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Compass,
  FolderLock,
  HeartHandshake,
  MessageCircleHeart,
  Shield,
  LogIn,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { NetworkStatusBanner } from "./NetworkStatusBanner";
import { NotificationBell } from "./NotificationBell";

const NAV_ITEMS = [
  { href: "/discover", label: "Explore", icon: Compass },
  { href: "/matches", label: "Matches", icon: HeartHandshake },
  { href: "/consultant-chat", label: "Consultant", icon: MessageCircleHeart },
  { href: "/vault", label: "Vault", icon: FolderLock },
] as const;

export function AppShell({
  children,
  hideHeader = false,
  hideMobileBottomNav = false,
}: {
  children: React.ReactNode;
  hideHeader?: boolean;
  hideMobileBottomNav?: boolean;
}) {
  const pathname = usePathname();
  const { isAuthenticated, isHydrating, user } = useAuth();
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    const sync = () => {
      setModalOpen(document.body.dataset.sycModalOpen === "true");
    };
    sync();
    window.addEventListener("syc:modal-state", sync);
    return () => window.removeEventListener("syc:modal-state", sync);
  }, []);

  const isAuthRoute =
    pathname === "/login" ||
    pathname === "/register" ||
    pathname.startsWith("/mfa");
  const shouldHideBottomNav = hideMobileBottomNav || isAuthRoute || modalOpen;

  return (
    <div className="min-h-dvh flex flex-col bg-[#F3ECE1] text-[#1D3B2F]">
      <NetworkStatusBanner />
      {/* Header: compact 56px on mobile, spacious 72px on desktop */}
      {!hideHeader && (
        <header className="sticky top-0 z-30 bg-[#F3ECE1]/95 backdrop-blur-sm border-b border-[#1D3B2F]/12 safe-top-pad">
        <div className="mx-auto flex h-14 md:h-[72px] max-w-[1280px] items-center justify-between px-4 md:px-8">
          <Link
            href="/"
            className="inline-flex items-center py-1 shrink-0"
            aria-label="Select Your Clinic home"
          >
            <img
              src="/brand/logo-light.svg"
              alt="select your clinic"
              className="h-6 md:h-7 w-auto min-w-[120px]"
            />
          </Link>

          {/* Desktop navigation */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-1"
          >
            {NAV_ITEMS.map((item) => {
              const active =
                pathname === item.href ||
                pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={[
                    "relative inline-flex items-center gap-2 rounded-full px-4 py-2 text-[15px] font-semibold transition-colors",
                    active
                      ? "bg-[#1D3B2F] text-[#F3ECE1]"
                      : "text-[#1D3B2F] hover:bg-[#1D3B2F]/8",
                  ].join(" ")}
                >
                  {active && (
                    <span
                      className="h-2 w-2 rounded-full bg-[#E89A73]"
                      aria-hidden="true"
                    />
                  )}
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          {/* Right actions */}
          <div className="flex items-center gap-2">
            {!isHydrating && isAuthenticated ? (
              <>
                {(user?.role === "PLATFORM_ADMIN" ||
                  user?.role === "SUPER_ADMIN") && (
                  <Link
                    href="/admin"
                    className={[
                      "inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] font-bold transition-colors min-h-[40px]",
                      pathname.startsWith("/admin")
                        ? "bg-[#C4693F] text-[#FFFDF8]"
                        : "bg-[#1D3B2F] text-[#F3ECE1] hover:bg-[#152D23]",
                    ].join(" ")}
                  >
                    <Shield className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Admin</span>
                  </Link>
                )}
                <NotificationBell />
                <Link
                  href="/settings/privacy"
                  className={[
                    "inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-[14px] font-semibold border transition-colors min-h-[40px]",
                    pathname.startsWith("/settings")
                      ? "bg-[#1D3B2F] text-[#F3ECE1] border-[#1D3B2F]"
                      : "bg-[#FFFDF8] text-[#1D3B2F] border-[#1D3B2F]/20 hover:border-[#1D3B2F]",
                  ].join(" ")}
                >
                  <Shield className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">Privacy & Profile</span>
                </Link>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <Link
                  href="/login"
                  className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[14px] font-semibold text-[#1D3B2F] hover:bg-[#1D3B2F]/8 min-h-[40px]"
                >
                  <LogIn className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Sign in</span>
                </Link>
                <Link
                  href="/discover"
                  className="hidden sm:inline-flex items-center rounded-full bg-[#1D3B2F] px-4 py-2 text-[14px] font-bold text-[#F3ECE1] hover:bg-[#152D23] min-h-[40px]"
                >
                  Explore freely
                </Link>
              </div>
            )}
          </div>
        </div>
      </header>
      )}

      {/* Main Content */}
      <main
        className={[
          "flex-1 w-full",
          shouldHideBottomNav ? "" : "pb-24 md:pb-8",
        ].join(" ")}
      >
        {children}
      </main>

      {/* Mobile Thumb-Zone Bottom Bar (360px - 767px) — auto-hidden on auth screens & open modals */}
      {!shouldHideBottomNav && (
        <nav
          aria-label="Mobile navigation"
          className="fixed bottom-0 inset-x-0 z-40 md:hidden bg-[#FFFDF8]/95 backdrop-blur-sm border-t border-[#1D3B2F]/14 safe-bottom-pad"
        >
          <div className="grid grid-cols-4 gap-1 px-2 pt-1.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active =
                pathname === item.href ||
                pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={[
                    "relative flex flex-col items-center justify-center gap-0.5 rounded-2xl py-2 min-h-[52px] text-[12px] font-semibold transition-colors",
                    active ? "text-[#1D3B2F]" : "text-[#3F594E]",
                  ].join(" ")}
                >
                  <span className="relative">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                    {active && (
                      <span
                        className="absolute -top-0.5 -right-1.5 h-2 w-2 rounded-full bg-[#C4693F]"
                        aria-hidden="true"
                      />
                    )}
                  </span>
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
