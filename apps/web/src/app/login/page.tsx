"use client";

import React, { Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { PatientAuthForm } from "@/components/PatientAuthForm";
import { Card, useToast } from "@/design-system";
import { getDefaultHomeForUser } from "@/lib/role-routing";

const GOOGLE_ERROR_MESSAGES: Record<string, string> = {
  google_canceled: "Google sign-in was canceled. You can try again anytime.",
  google_not_configured:
    "Google sign-in is being activated right now — please sign in with your phone or email below.",
  google_session_expired:
    "Your Google sign-in session expired. Please try again.",
  google_unverified_email:
    "Your Google account needs a verified email address to continue.",
  account_disabled:
    "This account is currently disabled. Please contact info@selectyourclinic.com.",
  google_failed:
    "We couldn't complete Google sign-in right now. Please try again or use phone/email.",
};

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get("next");
  const oauthErrorCode = searchParams.get("error");
  const oauthErrorMessage = oauthErrorCode
    ? (GOOGLE_ERROR_MESSAGES[oauthErrorCode] ?? null)
    : null;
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

        {oauthErrorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl border border-[#8C2D19]/35 bg-[#8C2D19]/8 p-3.5 text-[14px] text-[#8C2D19]"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{oauthErrorMessage}</span>
          </div>
        )}

        <PatientAuthForm
          initialMode="login"
          allowModeSwitch={false}
          submitLoginLabel="Sign in"
          googleNextPath={nextPath || "/discover"}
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
