"use client";

import React, { Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { PatientAuthForm } from "@/components/PatientAuthForm";
import { Card, useToast } from "@/design-system";
import { getDefaultHomeForUser } from "@/lib/role-routing";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get("next");
  const { pushToast } = useToast();

  return (
    <div className="mx-auto max-w-md px-4 py-8 md:py-16">
      <Card surface="warm-white" className="p-6 md:p-8 space-y-6">
        <div className="space-y-1.5">
          <h1 className="text-[28px] md:text-[32px] font-semibold leading-tight text-[#1D3B2F]">
            Welcome back<span className="text-[#C4693F]">.</span>
          </h1>
          <p className="text-[16px] text-[#3F594E]">
            Access{" "}
            <span className="font-editorial-italic text-[#A4522C] text-[1.08em]">
              your
            </span>{" "}
            clinic matches, unlocked pricing, encrypted messages, and medical
            vault.
          </p>
        </div>

        <PatientAuthForm
          initialMode="login"
          allowModeSwitch={false}
          submitLoginLabel="Sign in"
          onSuccess={(signedInUser) => {
            const destination = getDefaultHomeForUser(signedInUser, nextPath);
            if (signedInUser.mfaRequired && !signedInUser.mfaVerified) {
              pushToast(
                "Two-factor verification is required to continue.",
                "info",
              );
            } else {
              pushToast("Signed in.", "success");
            }
            router.push(destination);
          }}
        />

        <p className="text-center text-[15px] text-[#3F594E]">
          New to Select Your Clinic?{" "}
          <Link
            href={
              nextPath
                ? `/register?next=${encodeURIComponent(nextPath)}`
                : "/register"
            }
            className="font-semibold text-[#A4522C] underline underline-offset-4"
          >
            Create free access
          </Link>
        </p>
      </Card>
    </div>
  );
}

export default function LoginPage() {
  return (
    <AppShell hideMobileBottomNav>
      <Suspense fallback={<div className="p-8 text-center">Loading…</div>}>
        <LoginForm />
      </Suspense>
    </AppShell>
  );
}
