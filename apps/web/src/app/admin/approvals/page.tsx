"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Check, RefreshCw, X } from "lucide-react";
import { RequireRoleAuth } from "@/components/RequireRoleAuth";
import { useAdminRealtime } from "@/components/AdminRealtimeProvider";
import { ApiError, apiRequest } from "@/lib/api-client";
import { useToast } from "@/design-system";

interface PendingApprovalItem {
  id: string;
  requestedByAdminId: string;
  requestedByEmail: string | null;
  method: string;
  routePath: string;
  actionType: string;
  targetResource: string;
  targetId: string | null;
  payloadJson: Record<string, unknown>;
  payloadHash: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED";
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  expiresAt: string;
  createdAt: string;
}

const ACTION_LABELS: Record<string, string> = {
  ADMIN_USER_STATUS_UPDATED: "Update user account status",
  ADMIN_USER_ROLE_UPDATED: "Change user role or clinic assignment",
  ADMIN_SESSIONS_REVOKED: "Force sign-out user sessions",
  ADMIN_CLINIC_CREATED: "Create partner clinic",
  ADMIN_CLINIC_UPDATED: "Update partner clinic details",
  CLINIC_VERIFICATION_UPDATED: "Change clinic verification status",
  ADMIN_CREDITS_ADJUSTED: "Adjust clinic credit ledger",
  ADMIN_GUIDE_UPDATED: "Update patient guide profile",
  CLINIC_KNOWLEDGE_CREATED: "Add clinic knowledge entry",
  CLINIC_KNOWLEDGE_DELETED: "Remove clinic knowledge entry",
};

const STATUS_LABELS: Record<PendingApprovalItem["status"], string> = {
  PENDING: "Awaiting review",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  EXPIRED: "Expired",
};

function formatActionTitle(actionType: string): string {
  return ACTION_LABELS[actionType] ?? "Administrative change";
}

function summarizePayload(payloadJson: Record<string, unknown>): Array<[string, string]> {
  const body = (payloadJson.body ?? {}) as Record<string, unknown>;
  const entries: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(body)) {
    if (v === undefined) continue;
    const label = k
      .replace(/([A-Z])/g, " $1")
      .replace(/_/g, " ")
      .replace(/^\w/, (c) => c.toUpperCase());
    const formatted =
      typeof v === "boolean"
        ? v
          ? "Yes"
          : "No"
        : Array.isArray(v)
          ? v.join(", ")
          : typeof v === "object" && v !== null
            ? JSON.stringify(v)
            : String(v);
    entries.push([label, formatted]);
  }
  return entries;
}

export default function SuperAdminApprovalsPage() {
  return (
    <RequireRoleAuth allowedRoles={["SUPER_ADMIN"]}>
      <SuperAdminApprovalsConsole />
    </RequireRoleAuth>
  );
}

function SuperAdminApprovalsConsole() {
  const { pushToast } = useToast();
  const { versions } = useAdminRealtime();
  const [filter, setFilter] = useState<"PENDING" | "ALL" | "APPROVED" | "REJECTED">("PENDING");
  const [items, setItems] = useState<PendingApprovalItem[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const loadApprovals = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setLoading(true);
      try {
        const res = await apiRequest<{
          pendingCount: number;
          items: PendingApprovalItem[];
        }>(`/api/v1/super-admin/approvals?status=${filter}&limit=100`);
        setItems(res.items);
        setPendingCount(res.pendingCount);
      } catch (err) {
        if (!opts?.silent && err instanceof ApiError) pushToast(err.detail, "error");
      } finally {
        if (!opts?.silent) setLoading(false);
      }
    },
    [filter, pushToast],
  );

  useEffect(() => {
    void loadApprovals();
  }, [loadApprovals]);

  useEffect(() => {
    if (versions.approvals === 0) return;
    void loadApprovals({ silent: true });
  }, [versions.approvals, loadApprovals]);

  async function handleApprove(id: string) {
    setBusyId(id);
    try {
      await apiRequest(`/api/v1/super-admin/approvals/${id}/approve`, {
        method: "POST",
        headers: { "X-SYC-CSRF": "1" },
      });
      pushToast("Change approved and applied.", "success");
      await loadApprovals();
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setBusyId(null);
    }
  }

  async function handleReject(id: string) {
    setBusyId(id);
    try {
      await apiRequest(`/api/v1/super-admin/approvals/${id}/reject`, {
        method: "POST",
        headers: { "X-SYC-CSRF": "1" },
        body: rejectReason.trim() ? { reason: rejectReason.trim() } : {},
      });
      pushToast("Request rejected.", "info");
      setRejectingId(null);
      setRejectReason("");
      await loadApprovals();
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="min-h-screen bg-[#F3ECE1] text-[#1D3B2F]">
      <header className="border-b border-[#1D3B2F]/12 bg-[#FFFDF8]">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4 sm:px-6">
          <div className="flex items-center gap-4">
            <Link
              href="/admin"
              className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#1D3B2F]/70 hover:text-[#1D3B2F] transition-colors"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Admin Console</span>
            </Link>
            <span className="text-[#1D3B2F]/20">/</span>
            <h1 className="text-[16px] font-semibold tracking-tight text-[#1D3B2F]">
              Super Admin Approvals
            </h1>
          </div>

          <button
            type="button"
            onClick={() => void loadApprovals()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1D3B2F]/18 bg-[#FFFDF8] px-3 py-1.5 text-[13px] font-medium text-[#1D3B2F] hover:bg-[#F3ECE1] transition-colors disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-[#1D3B2F]/12 pb-5">
          <div>
            <p className="text-[12px] font-semibold uppercase tracking-wider text-[#1D3B2F]/55">
              Maker-Checker Governance
            </p>
            <h2 className="mt-1 text-[24px] font-semibold tracking-tight text-[#1D3B2F]">
              Pending production changes
            </h2>
            <p className="mt-1 text-[14px] text-[#1D3B2F]/70">
              Regular administrators cannot modify production records directly. Review and approve each queued change below.
            </p>
          </div>

          <div className="flex items-center gap-1 border border-[#1D3B2F]/15 rounded-lg bg-[#FFFDF8] p-1 self-start">
            {(["PENDING", "APPROVED", "REJECTED", "ALL"] as const).map((tab) => {
              const active = filter === tab;
              const label =
                tab === "PENDING"
                  ? `Pending (${pendingCount})`
                  : tab === "ALL"
                    ? "All"
                    : tab === "APPROVED"
                      ? "Approved"
                      : "Rejected";
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilter(tab)}
                  className={[
                    "rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors cursor-pointer",
                    active
                      ? "bg-[#1D3B2F] text-[#F3ECE1]"
                      : "text-[#1D3B2F]/70 hover:text-[#1D3B2F]",
                  ].join(" ")}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {loading ? (
          <div className="rounded-xl border border-[#1D3B2F]/12 bg-[#FFFDF8] p-10 text-center text-[14px] text-[#1D3B2F]/60">
            Loading approval queue…
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-[#1D3B2F]/12 bg-[#FFFDF8] p-10 text-center space-y-1">
            <p className="text-[15px] font-medium text-[#1D3B2F]">
              No requests in this view
            </p>
            <p className="text-[13px] text-[#1D3B2F]/60">
              When an administrator submits a clinic, credit, or user update, it will appear here for your review.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#1D3B2F]/12 rounded-xl border border-[#1D3B2F]/12 bg-[#FFFDF8] overflow-hidden">
            {items.map((item) => {
              const summaryRows = summarizePayload(item.payloadJson);
              const isPending = item.status === "PENDING";
              const isBusy = busyId === item.id;
              const isRejecting = rejectingId === item.id;

              return (
                <div key={item.id} className="p-5 sm:p-6 space-y-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h3 className="text-[16px] font-semibold text-[#1D3B2F]">
                          {formatActionTitle(item.actionType)}
                        </h3>
                        <span
                          className={[
                            "text-[12px] font-medium px-2 py-0.5 rounded-md",
                            item.status === "PENDING"
                              ? "bg-[#C4693F]/12 text-[#A8532C]"
                              : item.status === "APPROVED"
                                ? "bg-[#2E7D5B]/12 text-[#1F5E43]"
                                : "bg-[#1D3B2F]/8 text-[#1D3B2F]/65",
                          ].join(" ")}
                        >
                          {STATUS_LABELS[item.status]}
                        </span>
                      </div>
                      <p className="text-[13px] text-[#1D3B2F]/65">
                        Requested by{" "}
                        <span className="font-medium text-[#1D3B2F]">
                          {item.requestedByEmail ?? item.requestedByAdminId}
                        </span>{" "}
                        · {new Date(item.createdAt).toLocaleString()}
                      </p>
                    </div>

                    {isPending && !isRejecting && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleApprove(item.id)}
                          disabled={isBusy}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D3B2F] px-3.5 py-2 text-[13px] font-semibold text-[#F3ECE1] hover:bg-[#152D23] transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{isBusy ? "Applying…" : "Approve"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRejectingId(item.id);
                            setRejectReason("");
                          }}
                          disabled={isBusy}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#1D3B2F]/20 bg-[#FFFDF8] px-3.5 py-2 text-[13px] font-semibold text-[#1D3B2F] hover:bg-[#F3ECE1] transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Reject</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Proposed change details */}
                  <div className="rounded-lg border border-[#1D3B2F]/10 bg-[#F3ECE1]/45 px-4 py-3 text-[13px]">
                    <div className="flex flex-wrap gap-x-6 gap-y-1 text-[#1D3B2F]/65 pb-2 border-b border-[#1D3B2F]/10">
                      <span>
                        Route: <code className="text-[#1D3B2F]">{item.method} {item.routePath}</code>
                      </span>
                      {item.targetId && (
                        <span>
                          Target ID: <code className="text-[#1D3B2F]">{item.targetId}</code>
                        </span>
                      )}
                    </div>

                    {summaryRows.length > 0 ? (
                      <dl className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5">
                        {summaryRows.map(([k, v]) => (
                          <div key={k} className="flex flex-col">
                            <dt className="text-[11px] font-medium uppercase tracking-wide text-[#1D3B2F]/55">
                              {k}
                            </dt>
                            <dd className="text-[13px] font-medium text-[#1D3B2F] break-words">
                              {v}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    ) : (
                      <p className="mt-2 text-[#1D3B2F]/65">No additional payload fields.</p>
                    )}

                    {item.rejectionReason && (
                      <p className="mt-2.5 pt-2 border-t border-[#1D3B2F]/10 text-[#A8532C]">
                        Rejection note: {item.rejectionReason}
                      </p>
                    )}
                  </div>

                  {isRejecting && (
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <input
                        type="text"
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="Optional reason for rejecting this change"
                        className="flex-1 rounded-lg border border-[#1D3B2F]/20 bg-[#FFFDF8] px-3 py-2 text-[13px] text-[#1D3B2F] focus:outline-none focus:border-[#1D3B2F]"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleReject(item.id)}
                          disabled={isBusy}
                          className="rounded-lg bg-[#A8532C] px-3.5 py-2 text-[13px] font-semibold text-[#FFFDF8] hover:bg-[#8E4321] transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          Confirm reject
                        </button>
                        <button
                          type="button"
                          onClick={() => setRejectingId(null)}
                          className="rounded-lg border border-[#1D3B2F]/20 px-3 py-2 text-[13px] font-medium text-[#1D3B2F] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
