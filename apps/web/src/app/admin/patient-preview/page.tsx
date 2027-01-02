"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Compass,
  FolderLock,
  HeartHandshake,
  MessageCircle,
  Monitor,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  UserCog,
  UserPlus,
} from "lucide-react";
import { RequireRoleAuth } from "@/components/RequireRoleAuth";
import { Button, Card, Modal, Skeleton, useToast } from "@/design-system";
import { ApiError, apiRequest, type AuthUserSummary } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

interface TestPatientSummary {
  userId: string;
  patientProfileId: string;
  email: string | null;
  phone: string | null;
  caseReference: string;
  isActive: boolean;
  isShredded: boolean;
  journeyStage:
    | "NEW"
    | "ONBOARDING"
    | "MATCHED"
    | "CHATTING"
    | "DEACTIVATED";
  qualificationsCount: number;
  matchesCount: number;
  messagesCount: number;
  vaultFilesCount: number;
  createdAt: string;
}

const STAGE_LABELS: Record<TestPatientSummary["journeyStage"], string> = {
  NEW: "New account (Day 0)",
  ONBOARDING: "Case intake started",
  MATCHED: "Matched with clinic",
  CHATTING: "Active conversation",
  DEACTIVATED: "Deactivated (Delete Account tested)",
};

const FEATURE_SHORTCUTS = [
  {
    label: "Explore",
    path: "/discover",
    description: "Structured overview & verified clinic spotlights",
    icon: Compass,
  },
  {
    label: "Consultation Intake",
    path: "/onboarding",
    description: "4-step intake, 6-view dental camera, voice note & reveal",
    icon: Camera,
  },
  {
    label: "Matches & Offers",
    path: "/matches",
    description: "Approved clinics, blurred pricing & side-by-side compare",
    icon: HeartHandshake,
  },
  {
    label: "Consultant Chat",
    path: "/consultant-chat",
    description: "Encrypted chat, photo attachment & WhatsApp reference",
    icon: MessageCircle,
  },
  {
    label: "Medical Vault",
    path: "/vault",
    description: "Encrypted file uploads, EXIF removal & clinic toggles",
    icon: FolderLock,
  },
  {
    label: "Profile & Privacy",
    path: "/settings/privacy",
    description: "Account settings, email toggles & Delete Account test",
    icon: UserCog,
  },
] as const;

export default function AdminPatientPreviewPage() {
  return (
    <RequireRoleAuth allowedRoles={["PLATFORM_ADMIN", "SUPER_ADMIN"]}>
      <PatientPreviewConsole />
    </RequireRoleAuth>
  );
}

function PatientPreviewConsole() {
  const router = useRouter();
  const { applySession } = useAuth();
  const { pushToast } = useToast();

  const [summary, setSummary] = useState<TestPatientSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [resetModalOpen, setResetModalOpen] = useState(false);

  // Optional inline viewport preview
  const [viewportMode, setViewportMode] = useState<"desktop" | "mobile">(
    "mobile",
  );
  const [previewPath, setPreviewPath] = useState<string>("/discover");
  const [previewFrameKey, setPreviewFrameKey] = useState(0);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        testPatient: TestPatientSummary | null;
      }>("/api/v1/admin/test-patient/status");
      setSummary(res.testPatient);
    } catch (err) {
      pushToast(
        err instanceof ApiError
          ? err.detail
          : "Could not load test patient status.",
        "error",
      );
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  async function launchPatientSession(opts: {
    redirectTo: string;
    createFresh?: boolean;
  }) {
    const key = opts.createFresh ? "fresh" : opts.redirectTo;
    setBusyAction(key);
    try {
      const res = await apiRequest<{
        accessToken: string;
        redirectTo: string;
        user: AuthUserSummary;
      }>("/api/v1/admin/test-patient/session", {
        method: "POST",
        headers: { "X-SYC-CSRF": "1" },
        body: {
          redirectTo: opts.redirectTo,
          createFresh: Boolean(opts.createFresh),
        },
      });
      applySession(res.accessToken, res.user);
      pushToast(
        `Entered Patient Test Mode (${res.user.caseReference ?? "SYCT"}).`,
        "success",
      );
      router.push(res.redirectTo);
    } catch (err) {
      pushToast(
        err instanceof ApiError
          ? err.detail
          : "Unable to start test patient session.",
        "error",
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleReset(createFresh: boolean) {
    setBusyAction(createFresh ? "fresh-only" : "reset");
    try {
      const res = await apiRequest<{
        reset: true;
        testPatient: TestPatientSummary;
      }>("/api/v1/admin/test-patient/reset", {
        method: "POST",
        headers: { "X-SYC-CSRF": "1" },
        body: { createFresh },
      });
      setSummary(res.testPatient);
      setResetModalOpen(false);
      setPreviewFrameKey((k) => k + 1);
      pushToast(
        createFresh
          ? `Fresh disposable patient created (${res.testPatient.caseReference}).`
          : `Test patient reset to Day 0 (${res.testPatient.caseReference}).`,
        "success",
      );
    } catch (err) {
      pushToast(
        err instanceof ApiError
          ? err.detail
          : "Could not reset test patient.",
        "error",
      );
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="min-h-dvh bg-[#F3ECE1] text-[#1D3B2F]">
      {/* Top Admin Header */}
      <header className="sticky top-0 z-30 border-b border-[#1D3B2F]/12 bg-[#1D3B2F] text-[#F3ECE1]">
        <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between px-4 md:px-8">
          <div className="flex items-center gap-4">
            <Link
              href="/admin"
              className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[#F3ECE1]/85 hover:text-[#F3ECE1] transition"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Admin Console</span>
            </Link>
            <span className="text-[#F3ECE1]/25">|</span>
            <span className="text-[13.5px] font-semibold text-[#E89A73]">
              Patient Test Mode
            </span>
          </div>

          <button
            type="button"
            onClick={() => void loadStatus()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#F3ECE1]/20 px-3 py-1.5 text-[12.5px] font-medium text-[#F3ECE1] hover:bg-[#F3ECE1]/10 transition cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-[1280px] px-4 md:px-8 py-8 space-y-8">
        {/* Heading & Isolation Notice */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <h1 className="text-[28px] md:text-[34px] font-semibold leading-tight text-[#1D3B2F]">
              Patient Test Mode
            </h1>
            <p className="text-[15px] text-[#3F594E]">
              Test the complete patient experience under real PostgreSQL
              Row-Level Security and Vault encryption using an isolated test
              account. Real clinic queues, analytics, and outbound emails stay
              untouched.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              size="lg"
              loading={busyAction === "/discover"}
              onClick={() =>
                void launchPatientSession({ redirectTo: "/discover" })
              }
            >
              Open Full Patient View
              <ArrowRight className="h-4 w-4 inline ml-1.5" aria-hidden="true" />
            </Button>
          </div>
        </div>

        {/* 1. Test Account Summary + Primary Controls */}
        <Card surface="warm-white" className="p-6 md:p-7 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#1D3B2F]/10 pb-5">
            <div className="space-y-1">
              <p className="text-[12px] font-semibold uppercase tracking-wider text-[#A4522C]">
                Isolated Test Account
              </p>
              <h2 className="text-[20px] font-semibold text-[#1D3B2F]">
                {loading
                  ? "Loading test account…"
                  : summary
                    ? summary.caseReference
                    : "No test patient provisioned yet"}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                variant="secondary"
                size="md"
                disabled={!summary || busyAction !== null}
                onClick={() => setResetModalOpen(true)}
              >
                <RotateCcw className="h-4 w-4 inline mr-1.5" aria-hidden="true" />
                Reset Test Patient
              </Button>
              <Button
                variant="secondary"
                size="md"
                loading={busyAction === "fresh-only"}
                disabled={busyAction !== null && busyAction !== "fresh-only"}
                onClick={() => void handleReset(true)}
              >
                <UserPlus className="h-4 w-4 inline mr-1.5" aria-hidden="true" />
                Create Fresh Disposable Patient
              </Button>
            </div>
          </div>

          {loading ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
            </div>
          ) : summary ? (
            <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 text-[14px]">
              <div>
                <dt className="text-[12px] text-[#3F594E]">Test identity</dt>
                <dd className="font-mono text-[13px] font-medium text-[#1D3B2F] mt-1 break-all">
                  {summary.email ?? "No email"}
                </dd>
                {summary.phone && (
                  <dd className="font-mono text-[12.5px] text-[#3F594E]">
                    {summary.phone}
                  </dd>
                )}
              </div>

              <div>
                <dt className="text-[12px] text-[#3F594E]">Case reference</dt>
                <dd className="font-mono text-[15px] font-semibold text-[#1D3B2F] mt-1">
                  {summary.caseReference}
                </dd>
              </div>

              <div>
                <dt className="text-[12px] text-[#3F594E]">Current stage</dt>
                <dd
                  className={[
                    "font-semibold mt-1",
                    summary.journeyStage === "DEACTIVATED"
                      ? "text-[#8C2D19]"
                      : "text-[#1D3B2F]",
                  ].join(" ")}
                >
                  {STAGE_LABELS[summary.journeyStage]}
                </dd>
              </div>

              <div>
                <dt className="text-[12px] text-[#3F594E]">Activity counts</dt>
                <dd className="text-[#1D3B2F] font-medium mt-1">
                  {summary.matchesCount} matches · {summary.messagesCount}{" "}
                  messages · {summary.vaultFilesCount} vault files
                </dd>
              </div>
            </dl>
          ) : (
            <p className="text-[14.5px] text-[#3F594E]">
              Click <strong>Open Full Patient View</strong> or{" "}
              <strong>Create Fresh Disposable Patient</strong> to provision your
              first isolated test patient with its own Vault encryption key.
            </p>
          )}

          <div className="flex items-start gap-2.5 border-t border-[#1D3B2F]/10 pt-4 text-[13px] text-[#3F594E]">
            <ShieldCheck
              className="h-4 w-4 text-[#1D3B2F] shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <p>
              Your Admin session is preserved in a signed HttpOnly return
              cookie. Even if you test Delete Account on the test patient, you
              can return directly to this page without signing in again. Real
              patient accounts cannot be impersonated.
            </p>
          </div>
        </Card>

        {/* 2. Direct Feature Shortcuts */}
        <section className="space-y-4">
          <h2 className="text-[20px] font-semibold text-[#1D3B2F]">
            Direct Feature Shortcuts
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {FEATURE_SHORTCUTS.map((item) => {
              const Icon = item.icon;
              const isLoading = busyAction === item.path;
              return (
                <button
                  key={item.path}
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void launchPatientSession({ redirectTo: item.path })
                  }
                  className="group text-left rounded-2xl border border-[#1D3B2F]/14 bg-[#FFFDF8] p-5 space-y-2.5 hover:border-[#1D3B2F] transition-colors cursor-pointer disabled:opacity-60"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-[15.5px] font-semibold text-[#1D3B2F] group-hover:text-[#A4522C] transition-colors">
                      <Icon className="h-4 w-4 text-[#A4522C]" aria-hidden="true" />
                      {item.label}
                    </span>
                    <span className="text-[12px] font-semibold text-[#A4522C]">
                      {isLoading ? "Opening…" : "Open →"}
                    </span>
                  </div>
                  <p className="text-[13.5px] text-[#3F594E] leading-relaxed">
                    {item.description}
                  </p>
                </button>
              );
            })}
          </div>
        </section>

        {/* 3. Inline Viewport Preview (Same-Origin iframe, Desktop / Mobile 390x844 toggle) */}
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-[20px] font-semibold text-[#1D3B2F]">
                Inline Viewport Preview
              </h2>
              <p className="text-[13.5px] text-[#3F594E]">
                Inspect public and patient-facing layouts side by side at
                Mobile (390×844) or Desktop width.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border border-[#1D3B2F]/16 bg-[#FFFDF8] p-1">
                {(
                  [
                    { label: "Landing", path: "/" },
                    { label: "Explore", path: "/discover" },
                    { label: "Intake", path: "/onboarding" },
                    { label: "Register", path: "/register" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.path}
                    type="button"
                    onClick={() => setPreviewPath(tab.path)}
                    className={[
                      "rounded-lg px-2.5 py-1 text-[12px] font-semibold transition cursor-pointer",
                      previewPath === tab.path
                        ? "bg-[#1D3B2F] text-[#F3ECE1]"
                        : "text-[#3F594E] hover:text-[#1D3B2F]",
                    ].join(" ")}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex rounded-xl border border-[#1D3B2F]/16 bg-[#FFFDF8] p-1">
                <button
                  type="button"
                  onClick={() => setViewportMode("mobile")}
                  className={[
                    "inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[12px] font-semibold transition cursor-pointer",
                    viewportMode === "mobile"
                      ? "bg-[#1D3B2F] text-[#F3ECE1]"
                      : "text-[#3F594E] hover:text-[#1D3B2F]",
                  ].join(" ")}
                >
                  <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                  390×844
                </button>
                <button
                  type="button"
                  onClick={() => setViewportMode("desktop")}
                  className={[
                    "inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[12px] font-semibold transition cursor-pointer",
                    viewportMode === "desktop"
                      ? "bg-[#1D3B2F] text-[#F3ECE1]"
                      : "text-[#3F594E] hover:text-[#1D3B2F]",
                  ].join(" ")}
                >
                  <Monitor className="h-3.5 w-3.5" aria-hidden="true" />
                  Desktop
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-3xl border border-[#1D3B2F]/14 bg-[#FFFDF8] p-4 md:p-6 flex justify-center overflow-x-auto">
            <iframe
              key={`${previewPath}-${previewFrameKey}`}
              src={previewPath}
              title={`SelectYourClinic ${viewportMode} preview (${previewPath})`}
              className="rounded-2xl border border-[#1D3B2F]/18 bg-[#F3ECE1] transition-all duration-200"
              style={{
                width: viewportMode === "mobile" ? "390px" : "100%",
                height: viewportMode === "mobile" ? "844px" : "720px",
              }}
            />
          </div>
        </section>
      </main>

      {/* Reset Confirmation Modal */}
      <Modal
        open={resetModalOpen}
        onClose={() => setResetModalOpen(false)}
        title="Reset Test Patient?"
      >
        <div className="space-y-4">
          <p className="text-[14.5px] leading-relaxed text-[#3F594E]">
            This clears all onboarding answers, matches, chat threads, consents,
            and Vault files for{" "}
            <span className="font-mono font-semibold text-[#1D3B2F]">
              {summary?.caseReference}
            </span>{" "}
            so you can re-test from Day 0. Real patient data is never affected.
          </p>
          <div className="flex flex-col sm:flex-row gap-3">
            <Button
              variant="secondary"
              fullWidth
              onClick={() => setResetModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              fullWidth
              loading={busyAction === "reset"}
              onClick={() => void handleReset(false)}
            >
              Confirm reset
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
