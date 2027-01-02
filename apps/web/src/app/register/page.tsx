"use client";

import React, { Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { PatientAuthForm } from "@/components/PatientAuthForm";
import { Card, useToast } from "@/design-system";

function RegisterForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get("next") ?? "/onboarding";
  const { pushToast } = useToast();

  return (
    <div className="mx-auto max-w-lg px-4 py-8 md:py-14">
      <Card surface="warm-white" className="p-6 md:p-8 space-y-6">
        <div className="space-y-1.5">
          <h1 className="text-[28px] md:text-[32px] font-semibold leading-tight text-[#1D3B2F]">
            Your free patient access<span className="text-[#C4693F]">.</span>
          </h1>
          <p className="text-[16px] text-[#3F594E]">
            Always 100% free for{" "}
            <span className="font-editorial-italic text-[#A4522C] text-[1.08em]">
              you
            </span>
            . Create your encrypted space in 15 seconds to match and unlock
            pricing.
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

        <div className="flex items-start gap-2.5 rounded-2xl bg-[#DDE6DB]/65 p-3.5 text-[14px] text-[#1D3B2F]">
          <ShieldCheck className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Your identity is never shared with any clinic unless you explicitly
            choose to match or share your medical files.
          </span>
        </div>

        <p className="text-center text-[15px] text-[#3F594E]">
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
