"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, CheckCheck, RefreshCw } from "lucide-react";
import { RequireRoleAuth } from "@/components/RequireRoleAuth";
import { useAdminRealtime } from "@/components/AdminRealtimeProvider";
import { useToast } from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";

interface MyRequestItem {
  id: string;
  actionType: string;
  actionSummary: string;
  targetResource: string;
  targetId: string | null;
  method: string;
  routePath: string;
  payloadJson: Record<string, unknown>;
  status: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED";
  rejectionReason: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

const STATUS_LABELS: Record<MyRequestItem["status"], string> = {
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  EXPIRED: "Expired",
};

const RESOURCE_LABELS: Record<string, string> = {
  user: "User account",
  clinic: "Partner clinic",
  clinic_credits: "Clinic credits",
  guide: "Patient guide",
  clinic_knowledge: "Clinic knowledge",
  admin_resource: "Admin resource",
};

function summarizeBody(payloadJson: Record<string, unknown>): Array<[string, string]> {
  const body = (payloadJson.body ?? {}) as Record<string, unknown>;
  const rows: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(body)) {
    if (v === undefined) continue;
    const label = k
      .replace(/([A-Z])/g, " $1")
      .replace(/_/g, " ")
      .replace(/^\w/, (c) => c.toUpperCase());
    const val =
      typeof v === "boolean"
        ? v
          ? "Yes"
          : "No"
        : Array.isArray(v)
          ? v.join(", ")
          : typeof v === "object" && v !== null
            ? JSON.stringify(v)
            : String(v);
    rows.push([label, val]);
  }
  return rows;
}

export default function AdminMyRequestsPage() {
  return (
    <RequireRoleAuth allowedRoles={["PLATFORM_ADMIN", "SUPER_ADMIN"]}>
      <MyRequestsConsole />
    </RequireRoleAuth>
  );
}

function MyRequestsConsole() {
  const { pushToast } = useToast();
  const { versions, markAllRead } = useAdminRealtime();
  const [items, setItems] = useState<MyRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"ALL" | "PENDING" | "APPROVED" | "REJECTED">("ALL");

  const loadRequests = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setLoading(true);
      try {
        const res = await apiRequest<{ items: MyRequestItem[] }>(
          "/api/v1/admin/my-requests",
        );
        setItems(res.items);
      } catch (err) {
        if (!opts?.silent && err instanceof ApiError) pushToast(err.detail, "error");
      } finally {
        if (!opts?.silent) setLoading(false);
      }
    },
    [pushToast],
  );

  const markNotificationsRead = useCallback(async () => {
    await markAllRead();
  }, [markAllRead]);

  useEffect(() => {
    void loadRequests();
    void markNotificationsRead();
  }, [loadRequests, markNotificationsRead]);

  useEffect(() => {
    if (versions.myRequests === 0) return;
    void loadRequests({ silent: true });
  }, [versions.myRequests, loadRequests]);

  const visible = items.filter((i) =>
    filter === "ALL" ? true : i.status === filter,
  );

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
              My Requests
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void markNotificationsRead();
                pushToast("Notifications marked as read.", "info");
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1D3B2F]/18 bg-[#FFFDF8] px-3 py-1.5 text-[13px] font-medium text-[#1D3B2F] hover:bg-[#F3ECE1] transition-colors cursor-pointer"
            >
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Mark all read</span>
            </button>
            <button
              type="button"
              onClick={() => void loadRequests()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1D3B2F]/18 bg-[#FFFDF8] px-3 py-1.5 text-[13px] font-medium text-[#1D3B2F] hover:bg-[#F3ECE1] transition-colors disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-[#1D3B2F]/12 pb-5">
          <div>
            <p className="text-[12px] font-semibold uppercase tracking-wider text-[#1D3B2F]/55">
              Submitted Changes
            </p>
            <h2 className="mt-1 text-[24px] font-semibold tracking-tight text-[#1D3B2F]">
              Approval status &amp; review notes
            </h2>
            <p className="mt-1 text-[14px] text-[#3F594E]">
              Track every change you submitted for Super Admin review, including any feedback if a request was rejected.
            </p>
          </div>

          <div className="flex items-center gap-1 border border-[#1D3B2F]/15 rounded-lg bg-[#FFFDF8] p-1 self-start">
            {(["ALL", "PENDING", "APPROVED", "REJECTED"] as const).map((tab) => {
              const active = filter === tab;
              const label =
                tab === "ALL"
                  ? `All (${items.length})`
                  : tab === "PENDING"
                    ? "Pending"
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
          <div className="rounded-xl border border-[#1D3B2F]/12 bg-[#FFFDF8] p-10 text-center text-[14px] text-[#3F594E]">
            Loading your requests…
          </div>
        ) : visible.length === 0 ? (
          <div className="rounded-xl border border-[#1D3B2F]/12 bg-[#FFFDF8] p-10 text-center space-y-1">
            <p className="text-[15px] font-medium text-[#1D3B2F]">
              No requests in this view
            </p>
            <p className="text-[13px] text-[#3F594E]">
              When you submit a clinic, credit, or account update in the Admin Console, it will appear here.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#1D3B2F]/12 rounded-xl border border-[#1D3B2F]/12 bg-[#FFFDF8] overflow-hidden">
            {visible.map((item) => {
              const details = summarizeBody(item.payloadJson);
              const resourceLabel =
                RESOURCE_LABELS[item.targetResource] ?? item.targetResource;

              return (
                <div key={item.id} className="p-5 sm:p-6 space-y-3.5">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h3 className="text-[16px] font-semibold text-[#1D3B2F]">
                          {item.actionSummary}
                        </h3>
                        <span
                          className={[
                            "text-[12px] font-medium px-2 py-0.5 rounded-md",
                            item.status === "PENDING"
                              ? "bg-[#C4693F]/12 text-[#A8532C]"
                              : item.status === "APPROVED"
                                ? "bg-[#2E7D5B]/12 text-[#1F5E43]"
                                : item.status === "REJECTED"
                                  ? "bg-[#8C2D19]/10 text-[#8C2D19]"
                                  : "bg-[#1D3B2F]/8 text-[#1D3B2F]/65",
                          ].join(" ")}
                        >
                          {STATUS_LABELS[item.status]}
                        </span>
                      </div>
                      <p className="text-[13px] text-[#3F594E]">
                        {resourceLabel}
                        {item.targetId ? (
                          <>
                            {" "}
                            · <code className="text-[#1D3B2F]">{item.targetId.slice(0, 8)}</code>
                          </>
                        ) : null}{" "}
                        · Submitted {new Date(item.createdAt).toLocaleString()}
                        {item.reviewedAt
                          ? ` · Reviewed ${new Date(item.reviewedAt).toLocaleString()}`
                          : ""}
                      </p>
                    </div>
                  </div>

                  {item.status === "REJECTED" && (
                    <div className="rounded-lg border border-[#8C2D19]/25 bg-[#8C2D19]/6 px-4 py-3 text-[13.5px]">
                      <p className="text-[11.5px] font-semibold uppercase tracking-wide text-[#8C2D19]">
                        Reason from Super Admin
                      </p>
                      <p className="mt-0.5 text-[#1D3B2F]">
                        {item.rejectionReason?.trim() || "No reason was provided."}
                      </p>
                    </div>
                  )}

                  {details.length > 0 && (
                    <dl className="rounded-lg border border-[#1D3B2F]/10 bg-[#F3ECE1]/45 px-4 py-3 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-[13px]">
                      {details.map(([k, v]) => (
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
