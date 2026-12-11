"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Building2,
  CheckCircle2,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { PortalShell } from "@/components/PortalShell";
import { RequireRoleAuth } from "@/components/RequireRoleAuth";
import {
  Badge,
  Button,
  Card,
  ClinicLogo,
  Modal,
  Skeleton,
  useToast,
} from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";
import type { LogoSurfaceTone } from "@syc/shared-types";

interface AdminClinicRow {
  id: string;
  slug: string;
  name: string;
  legalName: string;
  countryCode: string;
  city: string;
  district: string;
  verificationStatus: "PENDING" | "VERIFIED" | "SUSPENDED";
  logoUrl: string | null;
  logoSurfaceTone: LogoSurfaceTone;
  activePlanTier: "VERIFIED" | "GROWTH" | "PRIORITY" | null;
  matchesCount: number;
  creditBalance: number;
  updatedAt: string;
}

interface AdminAuditLogRow {
  id: string;
  actorUserId: string | null;
  actorRole: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  clinicId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

const ADMIN_NAV = [
  {
    href: "/admin",
    label: "Platform Governance",
    icon: ShieldCheck,
    exact: true,
  },
];

export default function AdminPortalPage() {
  return (
    <RequireRoleAuth allowedRoles={["PLATFORM_ADMIN"]}>
      <PortalShell
        portalLabel="Platform Governance"
        roleLabel="Platform Admin"
        navItems={ADMIN_NAV}
      >
        <AdminWorkspace />
      </PortalShell>
    </RequireRoleAuth>
  );
}

function AdminWorkspace() {
  const { pushToast } = useToast();
  const [activeTab, setActiveTab] = useState<"clinics" | "audit">("clinics");

  // Clinics state
  const [clinics, setClinics] = useState<AdminClinicRow[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [loadingClinics, setLoadingClinics] = useState(true);
  const [moderationTarget, setModerationTarget] = useState<{
    clinic: AdminClinicRow;
    nextStatus: "VERIFIED" | "SUSPENDED" | "PENDING";
  } | null>(null);
  const [moderationReason, setModerationReason] = useState(
    "Verified credentials & accreditation review complete.",
  );
  const [savingModeration, setSavingModeration] = useState(false);

  // Audit logs state
  const [logs, setLogs] = useState<AdminAuditLogRow[]>([]);
  const [logsTotal, setLogsTotal] = useState(0);
  const [actionFilter, setActionFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const limit = 20;
  const [loadingLogs, setLoadingLogs] = useState(false);

  const loadClinics = useCallback(async () => {
    try {
      const res = await apiRequest<{ items: AdminClinicRow[] }>(
        "/api/v1/admin/clinics",
      );
      setClinics(res.items);
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setLoadingClinics(false);
    }
  }, [pushToast]);

  const loadLogs = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const params = new URLSearchParams();
      params.set("limit", String(limit));
      params.set("offset", String(offset));
      if (actionFilter.trim()) params.set("action", actionFilter.trim());
      if (roleFilter.trim()) params.set("actorRole", roleFilter.trim());

      const res = await apiRequest<{
        items: AdminAuditLogRow[];
        total: number;
      }>(`/api/v1/admin/audit-logs?${params.toString()}`);
      setLogs(res.items);
      setLogsTotal(res.total);
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setLoadingLogs(false);
    }
  }, [offset, actionFilter, roleFilter, pushToast]);

  useEffect(() => {
    void loadClinics();
  }, [loadClinics]);

  useEffect(() => {
    if (activeTab === "audit") {
      void loadLogs();
    }
  }, [activeTab, loadLogs]);

  async function confirmModeration() {
    if (!moderationTarget) return;
    setSavingModeration(true);
    try {
      const res = await apiRequest<{
        id: string;
        verificationStatus: "PENDING" | "VERIFIED" | "SUSPENDED";
      }>(`/api/v1/admin/clinics/${moderationTarget.clinic.id}/verification`, {
        method: "PATCH",
        body: {
          verificationStatus: moderationTarget.nextStatus,
          ...(moderationReason.trim().length >= 3
            ? { reason: moderationReason.trim() }
            : {}),
        },
      });
      setClinics((prev) =>
        prev.map((c) =>
          c.id === res.id ? { ...c, verificationStatus: res.verificationStatus } : c,
        ),
      );
      pushToast(
        `${moderationTarget.clinic.name} updated to ${res.verificationStatus}.`,
        "success",
      );
      setModerationTarget(null);
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setSavingModeration(false);
    }
  }

  const visibleClinics =
    statusFilter === "ALL"
      ? clinics
      : clinics.filter((c) => c.verificationStatus === statusFilter);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] md:text-[34px] font-semibold text-[#1D3B2F] leading-tight">
            Platform{" "}
            <span className="font-editorial-italic text-[#A4522C] text-[1.06em]">
              verification
            </span>{" "}
            &amp; security audit.
          </h1>
          <p className="text-[15px] text-[#3F594E] mt-1">
            Approve or suspend clinic accreditation and inspect immutable audit trails (zero patient PHI exposed).
          </p>
        </div>

        <div className="inline-flex rounded-full bg-[#FFFDF8] border border-[#1D3B2F]/18 p-1 self-start">
          <button
            type="button"
            onClick={() => setActiveTab("clinics")}
            className={[
              "inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold transition-colors",
              activeTab === "clinics"
                ? "bg-[#1D3B2F] text-[#F3ECE1]"
                : "text-[#1D3B2F]",
            ].join(" ")}
          >
            <Building2 className="h-4 w-4" aria-hidden="true" />
            <span>Clinics ({clinics.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("audit")}
            className={[
              "inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold transition-colors",
              activeTab === "audit"
                ? "bg-[#1D3B2F] text-[#F3ECE1]"
                : "text-[#1D3B2F]",
            ].join(" ")}
          >
            <Activity className="h-4 w-4" aria-hidden="true" />
            <span>Audit logs</span>
          </button>
        </div>
      </div>

      {activeTab === "clinics" && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(["ALL", "VERIFIED", "PENDING", "SUSPENDED"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                className={[
                  "rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition-colors",
                  statusFilter === s
                    ? "bg-[#1D3B2F] text-[#F3ECE1]"
                    : "bg-[#FFFDF8] border border-[#1D3B2F]/18 text-[#1D3B2F]",
                ].join(" ")}
              >
                {s}
              </button>
            ))}
          </div>

          {loadingClinics ? (
            <div className="space-y-3">
              <Skeleton className="h-36 w-full" />
              <Skeleton className="h-36 w-full" />
            </div>
          ) : (
            <div className="space-y-3">
              {visibleClinics.map((clinic) => (
                <Card
                  key={clinic.id}
                  surface="warm-white"
                  className="p-4 md:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="flex items-start sm:items-center gap-4 min-w-0">
                    <ClinicLogo
                      clinicName={clinic.name}
                      logoUrl={clinic.logoUrl}
                      logoSurfaceTone={clinic.logoSurfaceTone}
                      size="sm"
                    />
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          tone={
                            clinic.verificationStatus === "VERIFIED"
                              ? "verified"
                              : clinic.verificationStatus === "SUSPENDED"
                                ? "featured"
                                : "featured"
                          }
                        >
                          {clinic.verificationStatus}
                        </Badge>
                        {clinic.activePlanTier && (
                          <Badge tone="neutral">
                            {clinic.activePlanTier}
                          </Badge>
                        )}
                      </div>
                      <p className="text-[17px] font-semibold text-[#1D3B2F]">
                        {clinic.name}
                      </p>
                      <p className="text-[13px] text-[#3F594E]">
                        {clinic.district}, {clinic.city} ({clinic.countryCode}) ·{" "}
                        {clinic.matchesCount} matches · {clinic.creditBalance} credits
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {clinic.verificationStatus !== "VERIFIED" && (
                      <Button
                        type="button"
                        size="md"
                        onClick={() => {
                          setModerationReason(
                            "Clinical accreditation and legal documentation verified.",
                          );
                          setModerationTarget({
                            clinic,
                            nextStatus: "VERIFIED",
                          });
                        }}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Approve</span>
                      </Button>
                    )}
                    {clinic.verificationStatus !== "SUSPENDED" && (
                      <Button
                        type="button"
                        size="md"
                        variant="danger"
                        onClick={() => {
                          setModerationReason(
                            "Temporary compliance hold pending review.",
                          );
                          setModerationTarget({
                            clinic,
                            nextStatus: "SUSPENDED",
                          });
                        }}
                      >
                        <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Suspend</span>
                      </Button>
                    )}
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === "audit" && (
        <Card surface="warm-white" className="p-5 md:p-6 space-y-4">
          <div className="flex flex-col md:flex-row gap-3">
            <input
              type="text"
              placeholder="Filter action (e.g. AUTH_MFA_ENABLED)"
              value={actionFilter}
              onChange={(e) => {
                setOffset(0);
                setActionFilter(e.target.value);
              }}
              className="flex-1 min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[14px] text-[#1D3B2F]"
            />
            <select
              aria-label="Filter by actor role"
              value={roleFilter}
              onChange={(e) => {
                setOffset(0);
                setRoleFilter(e.target.value);
              }}
              className="min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[14px] text-[#1D3B2F]"
            >
              <option value="">All roles</option>
              <option value="PATIENT">PATIENT</option>
              <option value="CLINIC_ADMIN">CLINIC_ADMIN</option>
              <option value="CLINIC_STAFF">CLINIC_STAFF</option>
              <option value="PATIENT_GUIDE">PATIENT_GUIDE</option>
              <option value="PLATFORM_ADMIN">PLATFORM_ADMIN</option>
              <option value="ANONYMOUS">ANONYMOUS</option>
            </select>
          </div>

          {loadingLogs ? (
            <Skeleton className="h-48 w-full" />
          ) : logs.length === 0 ? (
            <p className="text-[14px] text-[#3F594E] py-6 text-center">
              No audit log entries match the active filters.
            </p>
          ) : (
            <>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead>
                    <tr className="border-b border-[#1D3B2F]/14 text-[11px] uppercase tracking-wider text-[#3F594E]">
                      <th className="py-2.5 pr-3">Timestamp</th>
                      <th className="py-2.5 pr-3">Action</th>
                      <th className="py-2.5 pr-3">Actor Role</th>
                      <th className="py-2.5">Resource</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map((log) => (
                      <tr
                        key={log.id}
                        className="border-b border-[#1D3B2F]/8 last:border-0"
                      >
                        <td className="py-2.5 pr-3 text-[#3F594E] whitespace-nowrap">
                          {new Date(log.createdAt).toLocaleString()}
                        </td>
                        <td className="py-2.5 pr-3 font-mono font-semibold text-[#1D3B2F]">
                          {log.action}
                        </td>
                        <td className="py-2.5 pr-3">
                          <Badge tone="neutral">
                            {log.actorRole ?? "SYSTEM"}
                          </Badge>
                        </td>
                        <td className="py-2.5 text-[#3F594E] font-mono text-[12px]">
                          {log.resourceType}
                          {log.resourceId ? ` · ${log.resourceId.slice(0, 8)}` : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="space-y-2 md:hidden">
                {logs.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-2xl border border-[#1D3B2F]/12 bg-[#FFFDF8] p-3.5 space-y-1 text-[13px]"
                  >
                    <p className="font-mono font-semibold text-[#1D3B2F]">
                      {log.action}
                    </p>
                    <p className="text-[12px] text-[#3F594E]">
                      {log.actorRole ?? "SYSTEM"} · {log.resourceType}
                    </p>
                    <p className="text-[11px] text-[#3F594E]">
                      {new Date(log.createdAt).toLocaleString()}
                    </p>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between pt-2 text-[13px] text-[#3F594E]">
                <span>
                  Showing {offset + 1}–{Math.min(offset + logs.length, logsTotal)}{" "}
                  of {logsTotal}
                </span>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="md"
                    variant="secondary"
                    disabled={offset === 0}
                    onClick={() => setOffset(Math.max(0, offset - limit))}
                  >
                    Previous
                  </Button>
                  <Button
                    type="button"
                    size="md"
                    variant="secondary"
                    disabled={offset + limit >= logsTotal}
                    onClick={() => setOffset(offset + limit)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </>
          )}
        </Card>
      )}

      {/* Explicit Confirmation Modal for Clinic Verification Status */}
      <Modal
        open={moderationTarget !== null}
        onClose={() => setModerationTarget(null)}
        title={
          moderationTarget
            ? `Change status for ${moderationTarget.clinic.name}?`
            : "Confirm moderation"
        }
      >
        {moderationTarget && (
          <div className="space-y-4">
            <p className="text-[14px] text-[#3F594E]">
              Target verification status:{" "}
              <strong className="text-[#1D3B2F]">
                {moderationTarget.nextStatus}
              </strong>
              . This change is logged immutably in <code className="font-mono">audit_logs</code>.
            </p>
            <div>
              <label
                htmlFor="moderation-reason"
                className="block text-[13px] font-semibold text-[#1D3B2F] mb-1"
              >
                Moderation reason (recorded in audit trail)
              </label>
              <textarea
                id="moderation-reason"
                rows={3}
                value={moderationReason}
                onChange={(e) => setModerationReason(e.target.value)}
                className="w-full rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] p-3 text-[14px] text-[#1D3B2F]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => setModerationTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant={
                  moderationTarget.nextStatus === "SUSPENDED"
                    ? "danger"
                    : "primary"
                }
                size="md"
                loading={savingModeration}
                onClick={confirmModeration}
              >
                Confirm {moderationTarget.nextStatus}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
