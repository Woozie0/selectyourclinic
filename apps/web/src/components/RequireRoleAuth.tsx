"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { Card, Skeleton } from "@/design-system";
import type { AuthUserSummary } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { getDefaultHomeForUser } from "@/lib/role-routing";

export function RequireRoleAuth({
  allowedRoles,
  children,
}: {
  allowedRoles: Array<AuthUserSummary["role"]>;
  children: React.ReactNode;
}) {
  const { user, isHydrating } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (isHydrating) return;
    if (!user) {
      router.replace(`/login?next=${encodeURIComponent(pathname || "/")}`);
      return;
    }
    if (user.mfaRequired && !user.mfaVerified) {
      router.replace(user.mfaEnrolled ? "/mfa/challenge" : "/mfa/setup");
      return;
    }
  }, [isHydrating, user, pathname, router]);

  if (isHydrating || !user) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10 space-y-4">
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-36 w-full" />
      </div>
    );
  }

  if (user.mfaRequired && !user.mfaVerified) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10 space-y-4">
        <Skeleton className="h-36 w-full" />
      </div>
    );
  }

  if (!allowedRoles.includes(user.role)) {
    const homeHref = getDefaultHomeForUser(user);
    return (
      <div className="min-h-dvh bg-[#F3ECE1] flex items-center justify-center p-4">
        <Card surface="warm-white" className="max-w-md w-full p-6 space-y-4">
          <div className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[#8C2D19]/10 text-[#8C2D19]">
            <ShieldAlert className="h-5 w-5" aria-hidden="true" />
          </div>
          <h1 className="text-[22px] font-semibold text-[#1D3B2F]">
            Access restricted to authorized workspace roles
          </h1>
          <p className="text-[15px] text-[#3F594E]">
            Your signed-in role ({user.role}) does not have permission to open{" "}
            <span className="font-mono text-[13px]">{pathname}</span>.
          </p>
          <Link
            href={homeHref}
            className="inline-flex items-center justify-center rounded-full bg-[#1D3B2F] px-5 py-2.5 text-[14px] font-bold text-[#F3ECE1] hover:bg-[#152D23]"
          >
            Go to my workspace
          </Link>
        </Card>
      </div>
    );
  }

  return <>{children}</>;
}
