"use client";

import React, { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronUp, RotateCcw, Shield, ArrowLeft } from "lucide-react";
import { useToast } from "@/design-system";
import { ApiError, apiRequest, type AuthUserSummary } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

function hasAdminReturnCookie(): boolean {
  if (typeof document === "undefined") return false;
  return document.cookie
    .split(";")
    .some((c) => c.trim().startsWith("syc_has_admin_return=1"));
}

export function AdminTestModeBar() {
  const router = useRouter();
  const pathname = usePathname();
  const { user, applySession } = useAuth();
  const { pushToast } = useToast();

  const [collapsed, setCollapsed] = useState(false);
  const [hasReturnCookie, setHasReturnCookie] = useState(false);
  const [busy, setBusy] = useState<"reset" | "exit" | null>(null);
  const [inIframe, setInIframe] = useState(false);

  useEffect(() => {
    setHasReturnCookie(hasAdminReturnCookie());
    try {
      setInIframe(window.self !== window.top);
    } catch {
      setInIframe(true);
    }
  }, [pathname, user]);

  const isPreview = Boolean(user?.isAdminPreview);

  // Never render inside the embedded preview iframe itself
  if (inIframe) return null;

  // Don't show on /admin routes (user is already in Admin Console)
  if (pathname?.startsWith("/admin")) return null;

  async function handleExit() {
    if (busy) return;
    setBusy("exit");
    try {
      const res = await apiRequest<{
        accessToken: string;
        redirectTo: string;
        user: AuthUserSummary;
      }>("/api/v1/admin/test-patient/exit", {
        method: "POST",
        auth: false,
        retryOnUnauthorized: false,
        headers: { "X-SYC-CSRF": "1" },
      });
      applySession(res.accessToken, res.user);
      setHasReturnCookie(false);
      pushToast("Returned to Admin Console.", "success");
      router.push(res.redirectTo || "/admin/patient-preview");
    } catch (err) {
      pushToast(
        err instanceof ApiError
          ? err.detail
          : "Could not restore Admin session.",
        "error",
      );
    } finally {
      setBusy(null);
    }
  }

  async function handleReset() {
    if (busy) return;
    setBusy("reset");
    try {
      await apiRequest("/api/v1/admin/test-patient/reset", {
        method: "POST",
        headers: { "X-SYC-CSRF": "1" },
        body: { createFresh: false },
      });
      pushToast("Test patient data reset to Day 0.", "success");
      router.refresh();
    } catch (err) {
      pushToast(
        err instanceof ApiError
          ? err.detail
          : "Could not reset test patient.",
        "error",
      );
    } finally {
      setBusy(null);
    }
  }

  // Case A: Logged out (e.g. on /login or post-deletion) but HttpOnly admin return cookie is still valid
  if (!isPreview && hasReturnCookie) {
    return (
      <div className="fixed bottom-4 left-4 z-[60] safe-bottom-pad">
        <button
          type="button"
          onClick={() => void handleExit()}
          disabled={busy === "exit"}
          data-testid="return-to-admin-floating"
          className="inline-flex items-center gap-2 rounded-full bg-[#1D3B2F] px-4 py-2 text-[12.5px] font-semibold text-[#F3ECE1] shadow-lg border border-[#F3ECE1]/20 hover:bg-[#152D23] transition cursor-pointer disabled:opacity-60"
        >
          <ArrowLeft className="h-3.5 w-3.5 text-[#E89A73]" aria-hidden="true" />
          <span>
            {busy === "exit" ? "Restoring Admin…" : "Return to Admin Console"}
          </span>
        </button>
      </div>
    );
  }

  if (!isPreview) return null;

  // Case B: Collapsed unobtrusive pill (never blocks chat composer or camera shutter)
  if (collapsed) {
    return (
      <div className="fixed top-2 right-2 z-[60] safe-top-pad">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="inline-flex items-center gap-1.5 rounded-full bg-[#1D3B2F]/95 px-2.5 py-1 text-[11px] font-semibold text-[#F3ECE1] border border-[#E89A73]/40 shadow-sm cursor-pointer"
        >
          <Shield className="h-3 w-3 text-[#E89A73]" aria-hidden="true" />
          <span>Test Mode</span>
        </button>
      </div>
    );
  }

  // Case C: Compact h-8 top bar
  return (
    <div
      role="region"
      aria-label="Admin Patient Test Mode bar"
      data-testid="admin-test-mode-bar"
      className="sticky top-0 z-[60] h-8 w-full bg-[#10231B] text-[#F3ECE1] border-b border-[#E89A73]/30 px-3 flex items-center justify-between gap-2 text-[12px]"
    >
      <div className="flex items-center gap-2 min-w-0">
        <Shield className="h-3.5 w-3.5 text-[#E89A73] shrink-0" aria-hidden="true" />
        <span className="font-semibold truncate">
          Test Mode
          {user?.caseReference ? (
            <span className="font-mono text-[#E89A73] ml-1.5">
              · {user.caseReference}
            </span>
          ) : null}
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => void handleReset()}
          disabled={busy !== null}
          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11.5px] font-medium text-[#F3ECE1]/85 hover:bg-[#F3ECE1]/12 hover:text-[#F3ECE1] transition cursor-pointer disabled:opacity-50"
        >
          <RotateCcw className="h-3 w-3" aria-hidden="true" />
          <span>{busy === "reset" ? "Resetting…" : "Reset"}</span>
        </button>
        <button
          type="button"
          onClick={() => void handleExit()}
          disabled={busy !== null}
          data-testid="test-mode-return-admin"
          className="inline-flex items-center gap-1 rounded bg-[#C4693F] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#FFFDF8] hover:bg-[#A4522C] transition cursor-pointer disabled:opacity-50"
        >
          <span>{busy === "exit" ? "Exiting…" : "Return to Admin"}</span>
        </button>
        <button
          type="button"
          onClick={() => setCollapsed(true)}
          aria-label="Collapse Test Mode bar"
          className="inline-flex h-6 w-6 items-center justify-center rounded text-[#F3ECE1]/70 hover:bg-[#F3ECE1]/12 hover:text-[#F3ECE1] cursor-pointer"
        >
          <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
