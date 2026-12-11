"use client";

import React from "react";
import Link from "next/link";
import { Lock } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { Button, Card, Skeleton } from "@/design-system";

export function RequirePatientAuth({
  children,
  heading = "Sign in to continue",
  description = "Your health choices and medical files stay private and encrypted inside your account.",
}: {
  children: React.ReactNode;
  heading?: string;
  description?: string;
}) {
  const { isHydrating, isAuthenticated, user } = useAuth();

  if (isHydrating) {
    return (
      <div className="mx-auto max-w-[1000px] px-4 py-10 space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (!isAuthenticated || user?.role !== "PATIENT") {
    return (
      <div className="mx-auto max-w-lg px-4 py-12">
        <Card surface="warm-white" className="p-7 space-y-5">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#DDE6DB] text-[#1D3B2F]">
            <Lock className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <h1 className="text-[26px] font-semibold leading-tight text-[#1D3B2F]">
              {heading}
            </h1>
            <p className="text-[16px] text-[#3F594E]">{description}</p>
          </div>
          <div className="flex flex-col sm:flex-row gap-3 pt-1">
            <Link href="/register" className="flex-1">
              <Button fullWidth size="lg">
                Create free account
              </Button>
            </Link>
            <Link href="/login" className="flex-1">
              <Button fullWidth variant="secondary" size="lg">
                Sign in
              </Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  return <>{children}</>;
}
