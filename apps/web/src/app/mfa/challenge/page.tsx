"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, KeyRound, ShieldCheck } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { Button, Card, useToast } from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { getDefaultHomeForUser } from "@/lib/role-routing";

export default function MfaChallengePage() {
  const { user, isHydrating, applyMfaElevation, logout } = useAuth();
  const router = useRouter();
  const { pushToast } = useToast();

  const [code, setCode] = useState("");
  const [useBackupMode, setUseBackupMode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isHydrating) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    if (user.mfaVerified) {
      router.replace(getDefaultHomeForUser(user));
      return;
    }
    if (!user.mfaEnrolled) {
      router.replace("/mfa/setup");
    }
  }, [isHydrating, user, router]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const trimmed = code.trim();
    if (!useBackupMode && !/^\d{6}$/.test(trimmed)) {
      setError("Enter a valid 6-digit TOTP authenticator code.");
      return;
    }
    if (useBackupMode && trimmed.length < 6) {
      setError("Enter one of your single-use recovery codes.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<{ accessToken: string; mfaVerified: true }>(
        "/api/v1/auth/mfa/challenge",
        {
          method: "POST",
          body: { code: trimmed },
        },
      );
      const updatedUser = await applyMfaElevation(res.accessToken);
      pushToast("2FA verified.", "success");
      router.push(getDefaultHomeForUser(updatedUser));
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.detail);
      } else {
        setError("Verification failed. Please try a fresh code.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AppShell hideMobileBottomNav>
      <div className="mx-auto max-w-md px-4 py-10 md:py-16">
        <Card surface="warm-white" className="p-6 md:p-8 space-y-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full bg-[#1D3B2F]/8 px-3 py-1 text-[13px] font-semibold text-[#1D3B2F]">
              <ShieldCheck className="h-4 w-4 text-[#C4693F]" aria-hidden="true" />
              <span>Two-factor challenge</span>
            </div>
            <h1 className="text-[28px] font-semibold leading-tight text-[#1D3B2F]">
              Verify{" "}
              <span className="font-editorial-italic text-[#A4522C] text-[1.06em]">
                your
              </span>{" "}
              session.
            </h1>
            <p className="text-[15px] text-[#3F594E]">
              {useBackupMode
                ? "Enter one of the 8 single-use recovery codes saved during 2FA setup."
                : "Enter the current 6-digit code from your authenticator app to unlock your workspace."}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-2xl border border-[#8C2D19]/40 bg-[#8C2D19]/8 p-3.5 text-[14px] text-[#8C2D19]"
            >
              <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={onSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="mfa-challenge-input"
                className="block text-[15px] font-semibold text-[#1D3B2F]"
              >
                {useBackupMode ? "Single-use recovery code" : "6-digit TOTP code"}
              </label>
              <input
                id="mfa-challenge-input"
                type="text"
                inputMode={useBackupMode ? "text" : "numeric"}
                autoComplete="one-time-code"
                maxLength={useBackupMode ? 16 : 6}
                required
                value={code}
                onChange={(e) =>
                  setCode(
                    useBackupMode
                      ? e.target.value.toUpperCase()
                      : e.target.value.replace(/[^0-9]/g, ""),
                  )
                }
                placeholder={useBackupMode ? "ABCD-EFGH" : "123456"}
                className="w-full min-h-[48px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-4 font-mono text-[20px] tracking-[0.2em] text-center text-[#1D3B2F]"
              />
            </div>

            <Button type="submit" fullWidth size="lg" loading={submitting}>
              Unlock workspace
            </Button>
          </form>

          <div className="pt-2 border-t border-[#1D3B2F]/10 flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#3F594E]">
            <button
              type="button"
              onClick={() => {
                setUseBackupMode((v) => !v);
                setCode("");
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 font-semibold text-[#1D3B2F] hover:text-[#A4522C]"
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {useBackupMode
                  ? "Use 6-digit authenticator code"
                  : "Use a recovery code instead"}
              </span>
            </button>
            <button
              type="button"
              onClick={() => logout().then(() => router.push("/login"))}
              className="font-semibold text-[#A4522C] underline underline-offset-4"
            >
              Sign out
            </button>
          </div>
        </Card>
      </div>
    </AppShell>
  );
}
