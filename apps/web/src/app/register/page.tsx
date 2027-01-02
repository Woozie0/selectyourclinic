"use client";

import React, { Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { PatientAuthForm } from "@/components/PatientAuthForm";
import { Card, useToast } from "@/design-system";

function RegisterForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get("next") ?? "/onboarding";
  const { pushToast } = useToast();

  return (
    <div className="mx-auto max-w-lg px-4 py-4 md:py-8">
      <Card surface="warm-white" className="p-4 sm:p-5 md:p-7 space-y-3">
        <div className="space-y-0.5">
          <h1 className="text-[22px] md:text-[28px] font-semibold leading-tight text-[#1D3B2F]">
            Create your free patient account
          </h1>
          <p className="text-[14px] text-[#3F594E]">
            Free for patients. Your encrypted space takes 15 seconds to set up.
          </p>
        </div>

        <PatientAuthForm
          initialMode="register"
          allowModeSwitch={false}
          submitRegisterLabel="Create my free access"
          onSuccess={() => {
            pushToast("Your encrypted patient space is ready.", "success");
            router.push(nextPath);
          }}
        />

        <p className="text-[12.5px] leading-relaxed text-[#3F594E] text-center">
          Your personal details stay private behind your case number until you
          approve a clinic match.
        </p>

        <p className="text-center text-[14px] text-[#3F594E] pt-1 border-t border-[#1D3B2F]/10">
          Already have an account?{" "}
          <Link
            href={
              nextPath
                ? `/login?next=${encodeURIComponent(nextPath)}`
                : "/login"
            }
            className="font-semibold text-[#A4522C] underline underline-offset-4"
          >
            Sign in
          </Link>
        </p>
      </Card>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <AppShell hideMobileBottomNav>
      <Suspense fallback={<div className="p-8 text-center">Loading…</div>}>
        <RegisterForm />
      </Suspense>
    </AppShell>
  );
}
