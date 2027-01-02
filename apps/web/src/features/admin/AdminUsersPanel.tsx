"use client";

import React, { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Badge, Button, Card, Modal, Skeleton, useToast } from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { downloadCsv } from "./csv";

function formatDeviceSummary(u: AdminUserRow): string | null {
  if (!u.lastDeviceType && !u.lastOs && !u.lastBrowser && !u.lastDeviceModel) {
    return null;
  }
  const typeLabel =
    u.lastDeviceType === "mobile"
      ? "Mobile"
      : u.lastDeviceType === "tablet"
        ? "Tablet"
        : u.lastDeviceType === "desktop"
          ? "Desktop"
          : "Device";
  const details = [u.lastOs, u.lastBrowser].filter(Boolean).join(", ");
  if (u.lastDeviceModel) {
    return details
      ? `${typeLabel} · ${u.lastDeviceModel} (${details})`
      : `${typeLabel} · ${u.lastDeviceModel}`;
  }
  return details ? `${typeLabel} · ${details}` : typeLabel;
}

function formatLocationSummary(u: AdminUserRow): string {
  const parts = [u.lastCity, u.lastCountry].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "Unknown";
}

const ROLE_LABELS: Record<AdminUserRow["role"], string> = {
  SUPER_ADMIN: "Super Admin",
  PLATFORM_ADMIN: "Admin",
  CLINIC_ADMIN: "Clinic Admin",
  CLINIC_STAFF: "Clinic Staff",
  PATIENT_GUIDE: "Patient Guide",
  PATIENT: "Patient",
};

export interface AdminUserRow {
  id: string;
  role:
    | "PATIENT"
    | "CLINIC_ADMIN"
    | "CLINIC_STAFF"
    | "PATIENT_GUIDE"
    | "PLATFORM_ADMIN"
    | "SUPER_ADMIN";
  email: string | null;
  hasPhone: boolean;
  isActive: boolean;
  mfaEnabled: boolean;
  countryCode: string | null;
  preferredLocale: string | null;
  emailNotificationsOptIn: boolean;
  clinicName: string | null;
  matchesCount: number;
  lastIp?: string | null;
  lastCountry?: string | null;
  lastRegion?: string | null;
  lastCity?: string | null;
  lastDeviceType?: string | null;
  lastOs?: string | null;
  lastBrowser?: string | null;
  lastDeviceModel?: string | null;
  lastSeenAt?: string | null;
  createdAt: string;
}

export interface SimpleClinicOption {
  id: string;
  name: string;
}

export function AdminUsersPanel({
  users,
  clinics,
  loading,
  onUsersChanged,
}: {
  users: AdminUserRow[];
  clinics: SimpleClinicOption[];
  loading: boolean;
  onUsersChanged: () => void;
}) {
  const { pushToast } = useToast();
  const { user: currentUser } = useAuth();
  const isSuperAdmin = currentUser?.role === "SUPER_ADMIN";
  const [roleFilter, setRoleFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  // Role editor modal
  const [roleTarget, setRoleTarget] = useState<AdminUserRow | null>(null);
  const [nextRole, setNextRole] = useState<AdminUserRow["role"]>("PATIENT");
  const [selectedClinicId, setSelectedClinicId] = useState("");
  const [savingRole, setSavingRole] = useState(false);

  // Permanent account removal modal (SUPER_ADMIN only)
  const [deleteTarget, setDeleteTarget] = useState<AdminUserRow | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [copiedIpId, setCopiedIpId] = useState<string | null>(null);

  function copyIp(userId: string, ip: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(ip);
      setCopiedIpId(userId);
      setTimeout(() => setCopiedIpId((prev) => (prev === userId ? null : prev)), 1500);
    }
  }

  async function confirmRemoveAccount() {
    if (!deleteTarget || deleteConfirmText.trim() !== "DELETE") return;
    setDeletingAccount(true);
    try {
      await apiRequest(`/api/v1/super-admin/users/${deleteTarget.id}`, {
        method: "DELETE",
        headers: { "X-SYC-CSRF": "1" },
      });
      pushToast("Account permanently removed and encrypted keys destroyed.", "success");
      setDeleteTarget(null);
      setDeleteConfirmText("");
      onUsersChanged();
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setDeletingAccount(false);
    }
  }

  const visible = users.filter((u) => {
    if (roleFilter !== "ALL" && u.role !== roleFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        (u.email?.toLowerCase().includes(q) ?? false) ||
        u.id.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q) ||
        (u.clinicName?.toLowerCase().includes(q) ?? false) ||
        (u.countryCode?.toLowerCase().includes(q) ?? false)
      );
    }
    return true;
  });

  async function toggleStatus(u: AdminUserRow) {
    setBusyId(u.id);
    try {
      await apiRequest(`/api/v1/admin/users/${u.id}/status`, {
        method: "PATCH",
        body: { isActive: !u.isActive },
      });
      pushToast(
        u.isActive ? "User suspended." : "User reactivated.",
        "success",
      );
      onUsersChanged();
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setBusyId(null);
    }
  }

  async function forceSignOut(u: AdminUserRow) {
    setBusyId(u.id);
    try {
      const res = await apiRequest<{ revokedCount: number }>(
        `/api/v1/admin/users/${u.id}/revoke-sessions`,
        { method: "POST" },
      );
      pushToast(
        `Revoked ${res.revokedCount} active session(s).`,
        "success",
      );
      onUsersChanged();
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setBusyId(null);
    }
  }

  async function saveRoleChange() {
    if (!roleTarget) return;
    setSavingRole(true);
    try {
      await apiRequest(`/api/v1/admin/users/${roleTarget.id}/role`, {
        method: "PATCH",
        body: {
          role: nextRole,
          clinicId:
            (nextRole === "CLINIC_ADMIN" || nextRole === "CLINIC_STAFF") &&
            selectedClinicId
              ? selectedClinicId
              : null,
        },
      });
      pushToast(`Updated role to ${nextRole}.`, "success");
      setRoleTarget(null);
      onUsersChanged();
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setSavingRole(false);
    }
  }

  function exportCsv() {
    downloadCsv(
      `syc-users-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        "ID",
        "Role",
        "Email",
        "Phone Linked",
        "Active",
        "2FA Enabled",
        "Country",
        "Locale",
        "Clinic",
        "Matches",
        "Created At",
      ],
      visible.map((u) => [
        u.id,
        u.role,
        u.email ?? "",
        u.hasPhone,
        u.isActive,
        u.mfaEnabled,
        u.countryCode ?? "",
        u.preferredLocale ?? "",
        u.clinicName ?? "",
        u.matchesCount,
        u.createdAt,
      ]),
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              "ALL",
              "PATIENT",
              "CLINIC_ADMIN",
              "CLINIC_STAFF",
              "PATIENT_GUIDE",
              "PLATFORM_ADMIN",
            ] as const
          ).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRoleFilter(r)}
              className={[
                "rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors cursor-pointer",
                roleFilter === r
                  ? "bg-[#1D3B2F] text-[#F3ECE1]"
                  : "bg-[#FFFDF8] border border-[#1D3B2F]/18 text-[#1D3B2F]",
              ].join(" ")}
            >
              {r.replace("_", " ")}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex-1 sm:flex-none sm:w-64">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search email, clinic, country…"
              className="w-full min-h-[40px] rounded-xl border border-[#1D3B2F]/18 bg-[#FFFDF8] px-3.5 text-[13.5px] text-[#1D3B2F] focus:outline-none focus:border-[#1D3B2F]"
            />
          </div>
          <Button variant="secondary" size="md" onClick={exportCsv}>
            Export CSV
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : visible.length === 0 ? (
        <Card surface="warm-white" className="p-8 text-center text-[#3F594E]">
          No users match your current filter.
        </Card>
      ) : (
        <Card surface="warm-white" className="overflow-hidden border-[#1D3B2F]/12">
          <div className="divide-y divide-[#1D3B2F]/10">
            {visible.map((u) => (
              <div
                key={u.id}
                className="px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-[#F3ECE1]/30 transition-colors"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[14.5px] font-semibold text-[#1D3B2F] break-all">
                      {u.email ?? (u.hasPhone ? "Phone-registered patient" : u.id)}
                    </span>
                    <Badge
                      tone={
                        u.role === "SUPER_ADMIN" || u.role === "PLATFORM_ADMIN"
                          ? "featured"
                          : u.role === "PATIENT"
                            ? "neutral"
                            : "verified"
                      }
                    >
                      {ROLE_LABELS[u.role]}
                    </Badge>
                    <Badge tone={u.isActive ? "verified" : "neutral"}>
                      {u.isActive ? "Active" : "Suspended"}
                    </Badge>
                    {u.mfaEnabled && <Badge tone="encrypted">2FA</Badge>}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[12.5px] text-[#3F594E]">
                    {u.hasPhone && <span>Phone linked</span>}
                    {u.countryCode && (
                      <span>
                        {u.countryCode} · {(u.preferredLocale ?? "en").toUpperCase()}
                      </span>
                    )}
                    {u.clinicName && (
                      <span className="font-medium text-[#1D3B2F]">
                        {u.clinicName}
                      </span>
                    )}
                    {u.role === "PATIENT" && <span>{u.matchesCount} matches</span>}
                    <span>Joined {new Date(u.createdAt).toLocaleDateString()}</span>
                  </div>

                  {/* Offline Client Telemetry (Device, Approximate Location, and SUPER_ADMIN IP) */}
                  {(formatDeviceSummary(u) || u.lastCountry || u.lastCity || (isSuperAdmin && u.lastIp)) && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[12px] text-[#3F594E]">
                      {formatDeviceSummary(u) && (
                        <span>
                          <span className="text-[#1D3B2F]/55">Device:</span>{" "}
                          <span className="text-[#1D3B2F]">{formatDeviceSummary(u)}</span>
                        </span>
                      )}
                      <span>
                        <span className="text-[#1D3B2F]/55">Location:</span>{" "}
                        <span className="text-[#1D3B2F]">{formatLocationSummary(u)}</span>
                      </span>
                      {isSuperAdmin && u.lastIp && (
                        <span className="inline-flex items-center gap-1.5">
                          <span className="text-[#1D3B2F]/55">IP:</span>
                          <code className="font-mono text-xs text-[#1D3B2F]">
                            {u.lastIp}
                          </code>
                          <button
                            type="button"
                            onClick={() => copyIp(u.id, u.lastIp!)}
                            aria-label="Copy IP address"
                            className="inline-flex items-center text-[#1D3B2F]/55 hover:text-[#1D3B2F] transition-colors cursor-pointer"
                          >
                            {copiedIpId === u.id ? (
                              <Check className="h-3.5 w-3.5 text-[#2E7D5B]" aria-hidden="true" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                          </button>
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button
                    variant="ghost"
                    size="md"
                    onClick={() => {
                      setRoleTarget(u);
                      setNextRole(u.role);
                      setSelectedClinicId(clinics[0]?.id ?? "");
                    }}
                  >
                    Role
                  </Button>
                  <Button
                    variant="ghost"
                    size="md"
                    loading={busyId === u.id}
                    onClick={() => void forceSignOut(u)}
                  >
                    Revoke sessions
                  </Button>
                  {u.role !== "PLATFORM_ADMIN" && u.role !== "SUPER_ADMIN" && (
                    <Button
                      variant={u.isActive ? "secondary" : "primary"}
                      size="md"
                      loading={busyId === u.id}
                      onClick={() => void toggleStatus(u)}
                    >
                      {u.isActive ? "Suspend" : "Reactivate"}
                    </Button>
                  )}
                  {isSuperAdmin &&
                    u.id !== currentUser?.id &&
                    u.role !== "SUPER_ADMIN" && (
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteTarget(u);
                          setDeleteConfirmText("");
                        }}
                        className="rounded-lg border border-[#A8532C]/30 bg-transparent px-3 py-2 text-[13px] font-medium text-[#A8532C] hover:bg-[#A8532C]/8 transition-colors cursor-pointer"
                      >
                        Remove Account
                      </button>
                    )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Modal
        open={Boolean(roleTarget)}
        onClose={() => setRoleTarget(null)}
        title="Assign Role & Clinic"
      >
        {roleTarget && (
          <div className="space-y-4">
            <p className="text-[14px] text-[#3F594E]">
              Account:{" "}
              <strong className="text-[#1D3B2F]">
                {roleTarget.email ?? roleTarget.id}
              </strong>
            </p>
            <div className="space-y-1.5">
              <label className="block text-[13px] font-semibold text-[#1D3B2F]">
                Role
              </label>
              <select
                value={nextRole}
                onChange={(e) =>
                  setNextRole(e.target.value as AdminUserRow["role"])
                }
                className="w-full min-h-[44px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3.5 text-[14px] text-[#1D3B2F]"
              >
                <option value="PATIENT">PATIENT</option>
                <option value="CLINIC_ADMIN">CLINIC_ADMIN</option>
                <option value="CLINIC_STAFF">CLINIC_STAFF</option>
                <option value="PATIENT_GUIDE">PATIENT_GUIDE</option>
                <option value="PLATFORM_ADMIN">PLATFORM_ADMIN</option>
              </select>
            </div>

            {(nextRole === "CLINIC_ADMIN" || nextRole === "CLINIC_STAFF") && (
              <div className="space-y-1.5">
                <label className="block text-[13px] font-semibold text-[#1D3B2F]">
                  Assign to clinic
                </label>
                <select
                  value={selectedClinicId}
                  onChange={(e) => setSelectedClinicId(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3.5 text-[14px] text-[#1D3B2F]"
                >
                  {clinics.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={() => setRoleTarget(null)}>
                Cancel
              </Button>
              <Button loading={savingRole} onClick={() => void saveRoleChange()}>
                Save role
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!deletingAccount) {
            setDeleteTarget(null);
            setDeleteConfirmText("");
          }
        }}
        title="Permanently remove account"
      >
        {deleteTarget && (
          <div className="space-y-4">
            <p className="text-[14px] leading-relaxed text-[#3F594E]">
              This destroys the account&apos;s encryption key, revokes all active
              sessions, and permanently locks login access. This cannot be undone.
            </p>
            <div className="rounded-lg border border-[#1D3B2F]/12 bg-[#F3ECE1]/55 px-3.5 py-2.5 text-[13px] space-y-1">
              <p className="font-semibold text-[#1D3B2F] break-all">
                {deleteTarget.email ?? "Phone-registered patient"}
              </p>
              <p className="text-[#3F594E]">
                Role: {ROLE_LABELS[deleteTarget.role]} · ID:{" "}
                <code className="text-[#1D3B2F]">{deleteTarget.id.slice(0, 8)}</code>
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[13px] font-medium text-[#1D3B2F]">
                Type <span className="font-semibold">DELETE</span> to confirm
              </label>
              <input
                type="text"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder="DELETE"
                autoComplete="off"
                className="w-full min-h-[42px] rounded-lg border border-[#1D3B2F]/20 bg-[#FFFDF8] px-3 text-[14px] text-[#1D3B2F] focus:outline-none focus:border-[#A8532C]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button
                variant="ghost"
                disabled={deletingAccount}
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteConfirmText("");
                }}
              >
                Cancel
              </Button>
              <button
                type="button"
                disabled={deleteConfirmText.trim() !== "DELETE" || deletingAccount}
                onClick={() => void confirmRemoveAccount()}
                className="rounded-lg bg-[#A8532C] px-4 py-2 text-[13.5px] font-semibold text-[#FFFDF8] hover:bg-[#8E4321] transition-colors disabled:opacity-45 cursor-pointer"
              >
                {deletingAccount ? "Removing…" : "Remove account"}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
