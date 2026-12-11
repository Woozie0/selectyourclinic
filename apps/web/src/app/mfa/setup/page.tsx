"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import {
  AlertCircle,
  Check,
  Copy,
  KeyRound,
  ShieldCheck,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { Button, Card, Skeleton, useToast } from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { getDefaultHomeForUser } from "@/lib/role-routing";

interface MfaSetupPayload {
  secretBase32: string;
  otpauthUri: string;
  backupCodes: string[];
}

export default function MfaSetupPage() {
  const { user, isHydrating, applyMfaElevation, logout } = useAuth();
  const router = useRouter();
  const { pushToast } = useToast();

  const [setupData, setSetupData] = useState<MfaSetupPayload | null>(null);
  const [qrSvg, setQrSvg] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [code, setCode] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [verifiedBackupStage, setVerifiedBackupStage] = useState(false);
  const [backupConfirmed, setBackupConfirmed] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedBackup, setCopiedBackup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nextRoute, setNextRoute] = useState<string>("/discover");
  const inBackupStageRef = useRef(false);

  useEffect(() => {
    if (isHydrating || inBackupStageRef.current) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    if (user.mfaVerified) {
      router.replace(getDefaultHomeForUser(user));
      return;
    }
    if (user.mfaEnrolled) {
      router.replace("/mfa/challenge");
      return;
    }

    let active = true;
    (async () => {
      try {
        const res = await apiRequest<MfaSetupPayload>("/api/v1/auth/mfa/setup", {
          method: "POST",
        });
        const svg = await QRCode.toString(res.otpauthUri, {
          type: "svg",
          margin: 1,
          width: 204,
          color: {
            dark: "#1D3B2F",
            light: "#FFFDF8",
          },
        });
        if (!active) return;
        setSetupData(res);
        setQrSvg(svg);
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError) {
          setError(err.detail);
        } else {
          setError("Unable to initialize authenticator setup.");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [isHydrating, user, router]);

  async function copyKey() {
    if (!setupData) return;
    await navigator.clipboard.writeText(setupData.secretBase32);
    setCopiedKey(true);
    pushToast("Authenticator key copied.", "info");
    setTimeout(() => setCopiedKey(false), 2000);
  }

  async function copyBackupCodes() {
    if (!setupData) return;
    await navigator.clipboard.writeText(setupData.backupCodes.join("\n"));
    setCopiedBackup(true);
    pushToast("All 8 recovery codes copied.", "info");
    setTimeout(() => setCopiedBackup(false), 2000);
  }

  async function onVerifyCode(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const cleaned = code.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(cleaned)) {
      setError("Enter the 6-digit code from your authenticator app.");
      return;
    }

    setVerifying(true);
    try {
      const verifyRes = await apiRequest<{
        accessToken: string;
        mfaVerified: true;
      }>("/api/v1/auth/mfa/verify", {
        method: "POST",
        body: { code: cleaned },
      });
      // Keep user on this page to view & confirm their 8 single-use recovery codes
      inBackupStageRef.current = true;
      setVerifiedBackupStage(true);
      const updatedUser = await applyMfaElevation(verifyRes.accessToken);
      setNextRoute(getDefaultHomeForUser(updatedUser));
      pushToast("Two-factor authentication verified.", "success");
    } catch (err) {
      inBackupStageRef.current = false;
      if (err instanceof ApiError) {
        setError(err.detail);
      } else {
        setError("Verification failed. Please check the current 6-digit code.");
      }
    } finally {
      setVerifying(false);
    }
  }

  return (
    <AppShell hideMobileBottomNav>
      <div className="mx-auto max-w-xl px-4 py-8 md:py-14">
        {loading ? (
          <Skeleton className="h-64 w-full" />
        ) : (
          <Card surface="warm-white" className="p-6 md:p-8 space-y-6">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 rounded-full bg-[#1D3B2F]/8 px-3 py-1 text-[13px] font-semibold text-[#1D3B2F]">
                <ShieldCheck className="h-4 w-4 text-[#C4693F]" aria-hidden="true" />
                <span>Mandatory TOTP security step</span>
              </div>
              <h1 className="text-[26px] md:text-[32px] font-semibold leading-tight text-[#1D3B2F]">
                {verifiedBackupStage ? (
                  <>
                    Save{" "}
                    <span className="font-editorial-italic text-[#A4522C] text-[1.06em]">
                      your
                    </span>{" "}
                    recovery codes.
                  </>
                ) : (
                  <>
                    Protect{" "}
                    <span className="font-editorial-italic text-[#A4522C] text-[1.06em]">
                      your
                    </span>{" "}
                    workspace.
                  </>
                )}
              </h1>
              <p className="text-[15px] text-[#3F594E]">
                {verifiedBackupStage
                  ? "Each recovery code can be used once if you ever lose access to your authenticator device. Store them securely — they are shown only once."
                  : "Privileged clinic, guide, and platform workspaces require time-based two-factor authentication (RFC 6238)."}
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

            {!verifiedBackupStage && setupData && (
              <div className="space-y-6">
                <div className="flex flex-col sm:flex-row items-center gap-5 rounded-2xl border border-[#1D3B2F]/12 bg-[#F3ECE1]/55 p-4">
                  <div
                    data-testid="mfa-qr-svg"
                    className="shrink-0 rounded-2xl border border-[#1D3B2F]/15 bg-[#FFFDF8] p-2.5 shadow-sm [&>svg]:h-[176px] [&>svg]:w-[176px]"
                    aria-label="Local TOTP QR code"
                    dangerouslySetInnerHTML={{ __html: qrSvg }}
                  />
                  <div className="flex-1 min-w-0 space-y-3 text-center sm:text-left">
                    <div>
                      <p className="text-[14px] font-semibold text-[#1D3B2F]">
                        1. Scan with any authenticator app
                      </p>
                      <p className="text-[13px] text-[#3F594E] mt-0.5">
                        Generated offline as pure vector SVG on this device.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <p className="text-[12px] font-semibold uppercase tracking-wide text-[#3F594E]">
                        Manual setup key
                      </p>
                      <div className="flex items-center gap-2 rounded-xl border border-[#1D3B2F]/15 bg-[#FFFDF8] px-3 py-2">
                        <code
                          data-testid="mfa-secret-key"
                          className="flex-1 truncate font-mono text-[13px] text-[#1D3B2F]"
                        >
                          {setupData.secretBase32}
                        </code>
                        <button
                          type="button"
                          onClick={copyKey}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-semibold text-[#A4522C] hover:bg-[#F3ECE1] shrink-0"
                        >
                          {copiedKey ? (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>{copiedKey ? "Copied" : "Copy key"}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <form onSubmit={onVerifyCode} className="space-y-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="mfa-setup-code"
                      className="block text-[15px] font-semibold text-[#1D3B2F]"
                    >
                      2. Enter the 6-digit verification code
                    </label>
                    <input
                      id="mfa-setup-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      required
                      value={code}
                      onChange={(e) =>
                        setCode(e.target.value.replace(/[^0-9]/g, ""))
                      }
                      placeholder="123456"
                      className="w-full min-h-[48px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-4 font-mono text-[20px] tracking-[0.25em] text-center text-[#1D3B2F]"
                    />
                  </div>
                  <Button type="submit" fullWidth size="lg" loading={verifying}>
                    Confirm 2FA & view recovery codes
                  </Button>
                </form>
              </div>
            )}

            {verifiedBackupStage && setupData && (
              <div className="space-y-5">
                <div className="rounded-2xl border border-[#1D3B2F]/15 bg-[#F3ECE1]/65 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#1D3B2F]">
                      <KeyRound className="h-4 w-4 text-[#C4693F]" aria-hidden="true" />
                      8 single-use recovery codes
                    </span>
                    <button
                      type="button"
                      onClick={copyBackupCodes}
                      className="inline-flex items-center gap-1 rounded-full bg-[#FFFDF8] border border-[#1D3B2F]/20 px-3 py-1 text-[12px] font-semibold text-[#1D3B2F] hover:border-[#1D3B2F]"
                    >
                      {copiedBackup ? (
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{copiedBackup ? "Copied" : "Copy all"}</span>
                    </button>
                  </div>
                  <div
                    data-testid="mfa-backup-codes"
                    className="grid grid-cols-2 gap-2"
                  >
                    {setupData.backupCodes.map((c) => (
                      <code
                        key={c}
                        className="rounded-xl bg-[#FFFDF8] border border-[#1D3B2F]/12 px-3 py-2 text-center font-mono text-[13px] font-semibold text-[#1D3B2F]"
                      >
                        {c}
                      </code>
                    ))}
                  </div>
                </div>

                <label className="flex items-start gap-3 rounded-2xl border border-[#1D3B2F]/15 bg-[#FFFDF8] p-3.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={backupConfirmed}
                    onChange={(e) => setBackupConfirmed(e.target.checked)}
                    className="mt-1 h-4 w-4 accent-[#1D3B2F]"
                  />
                  <span className="text-[14px] text-[#1D3B2F]">
                    I have stored these 8 recovery codes securely and understand
                    they will not be displayed again.
                  </span>
                </label>

                <Button
                  type="button"
                  fullWidth
                  size="lg"
                  disabled={!backupConfirmed}
                  onClick={() => router.push(nextRoute)}
                >
                  Continue to workspace
                </Button>
              </div>
            )}

            <div className="pt-2 border-t border-[#1D3B2F]/10 flex justify-between items-center text-[13px] text-[#3F594E]">
              <span>Signed in as {user?.role}</span>
              <button
                type="button"
                onClick={() => logout().then(() => router.push("/login"))}
                className="font-semibold text-[#A4522C] underline underline-offset-4"
              >
                Sign out
              </button>
            </div>
          </Card>
        )}
      </div>
    </AppShell>
  );
}
