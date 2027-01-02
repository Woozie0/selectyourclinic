"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { RequireRoleAuth } from "@/components/RequireRoleAuth";
import { AdminNotificationBell } from "@/components/AdminNotificationBell";
import { Badge, Button, Card, Skeleton, useToast } from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import {
  AdminUsersPanel,
  type AdminUserRow,
} from "@/features/admin/AdminUsersPanel";
import {
  AdminClinicsPanel,
  type AdminClinicRow,
} from "@/features/admin/AdminClinicsPanel";
import {
  AdminGuidesPanel,
  AdminMatchesPanel,
  AdminSystemPanel,
} from "@/features/admin/AdminOperationsPanel";
import { downloadCsv } from "@/features/admin/csv";

interface AdminOverviewMetrics {
  totalUsers: number;
  patientsCount: number;
  clinicsCount: number;
  verifiedClinicsCount: number;
  totalMatches: number;
  offersSentCount: number;
  bookedCount: number;
  activeSessionsCount: number;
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

type AdminSection =
  | "users"
  | "clinics"
  | "matches"
  | "guides"
  | "system"
  | "audit";

const SMOOTH_SPRING = {
  type: "spring" as const,
  stiffness: 280,
  damping: 28,
  mass: 0.9,
};

const SNAPPY_SPRING = {
  type: "spring" as const,
  stiffness: 420,
  damping: 32,
  mass: 0.8,
};

const SECTION_META: Record<
  AdminSection,
  { title: string; accent: string; subtitle: string }
> = {
  users: {
    title: "User",
    accent: "directory",
    subtitle: "Manage accounts, roles, clinic assignments, and active sessions.",
  },
  clinics: {
    title: "Partner",
    accent: "clinics",
    subtitle:
      "Onboard clinics, verify credentials, adjust B2B credits, and curate Concierge knowledge.",
  },
  matches: {
    title: "Marketplace",
    accent: "pipeline",
    subtitle:
      "Monitor patient matches, consultation progress, and confirmed offers.",
  },
  guides: {
    title: "Patient",
    accent: "guides",
    subtitle:
      "Configure consultant WhatsApp routing, availability, and active assignments.",
  },
  system: {
    title: "System",
    accent: "health",
    subtitle: "Live infrastructure latency and external integration status.",
  },
  audit: {
    title: "Security",
    accent: "audit",
    subtitle:
      "Immutable log of authentication, moderation, and administrative actions.",
  },
};

export default function AdminPortalPage() {
  return (
    <RequireRoleAuth allowedRoles={["PLATFORM_ADMIN", "SUPER_ADMIN"]}>
      <AdminConsole />
    </RequireRoleAuth>
  );
}

function AdminConsole() {
  const router = useRouter();
  const reduced = useReducedMotion();
  const { logout, user } = useAuth();
  const { pushToast } = useToast();
  const isSuperAdmin = user?.role === "SUPER_ADMIN";
  const [section, setSection] = useState<AdminSection>("users");
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState<number>(0);
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState<number>(0);
  const [queuedApprovalBanner, setQueuedApprovalBanner] = useState<string | null>(
    null,
  );

  const handleNotificationCountsChange = useCallback(
    (counts: { unreadCount: number; pendingApprovalsCount: number | null }) => {
      setUnreadNotificationsCount(counts.unreadCount);
      if (counts.pendingApprovalsCount !== null) {
        setPendingApprovalsCount(counts.pendingApprovalsCount);
      }
    },
    [],
  );

  // Overview KPIs
  const [overview, setOverview] = useState<AdminOverviewMetrics | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Users & Clinics shared state
  const [usersList, setUsersList] = useState<AdminUserRow[]>([]);
  const [usersTotal, setUsersTotal] = useState(0);
  const [loadingUsers, setLoadingUsers] = useState(true);

  const [clinics, setClinics] = useState<AdminClinicRow[]>([]);
  const [loadingClinics, setLoadingClinics] = useState(true);

  // Audit logs state
  const [logs, setLogs] = useState<AdminAuditLogRow[]>([]);
  const [logsTotal, setLogsTotal] = useState(0);
  const [actionFilter, setActionFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const limit = 25;
  const [loadingLogs, setLoadingLogs] = useState(false);

  const loadCoreData = useCallback(async () => {
    setRefreshing(true);
    try {
      const [ov, usr, cli] = await Promise.all([
        apiRequest<AdminOverviewMetrics>("/api/v1/admin/overview"),
        apiRequest<{ total: number; items: AdminUserRow[] }>(
          "/api/v1/admin/users?limit=200",
        ),
        apiRequest<{ items: AdminClinicRow[] }>("/api/v1/admin/clinics"),
      ]);
      setOverview(ov);
      setUsersList(usr.items);
      setUsersTotal(usr.total);
      setClinics(cli.items);
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setLoadingUsers(false);
      setLoadingClinics(false);
      setRefreshing(false);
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
    void loadCoreData();
    if (isSuperAdmin) {
      apiRequest<{ pendingCount: number }>(
        "/api/v1/super-admin/approvals?status=PENDING&limit=1",
      )
        .then((res) => setPendingApprovalsCount(res.pendingCount))
        .catch(() => {});
    }
  }, [loadCoreData, isSuperAdmin]);

  useEffect(() => {
    const handler = () => {
      setQueuedApprovalBanner(
        "Submitted for Super Admin approval. No changes are live yet.",
      );
    };
    window.addEventListener("syc:admin-approval-queued", handler);
    return () => window.removeEventListener("syc:admin-approval-queued", handler);
  }, []);

  useEffect(() => {
    if (section === "audit" && isSuperAdmin) {
      void loadLogs();
    }
  }, [section, loadLogs, isSuperAdmin]);

  async function handleLogout() {
    await logout();
    router.push("/login");
  }

  function exportAuditCsv() {
    downloadCsv(
      `syc-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`,
      ["Timestamp", "Action", "Actor Role", "Resource Type", "Resource ID"],
      logs.map((l) => [
        l.createdAt,
        l.action,
        l.actorRole ?? "",
        l.resourceType,
        l.resourceId ?? "",
      ]),
    );
  }

  const navGroups: Array<{
    heading: string;
    items: Array<{ key: AdminSection; label: string; count?: number }>;
  }> = [
    {
      heading: "Operations",
      items: [
        { key: "users", label: "Users", count: usersTotal },
        { key: "clinics", label: "Clinics", count: clinics.length },
        { key: "matches", label: "Matches & Offers" },
        { key: "guides", label: "Patient Guides" },
      ],
    },
    {
      heading: "Governance",
      items: isSuperAdmin
        ? [
            { key: "system", label: "System Health" },
            { key: "audit", label: "Audit Logs" },
          ]
        : [{ key: "system", label: "System Health" }],
    },
  ];

  const activeMeta = SECTION_META[section];

  return (
    <div className="min-h-dvh bg-[#F3ECE1] text-[#1D3B2F] flex flex-col lg:flex-row">
      {/* Desktop Left Sidebar — Fluid Evergreen Executive Rail */}
      <aside className="hidden lg:flex lg:fixed lg:inset-y-0 lg:left-0 lg:w-[256px] lg:flex-col bg-[#1D3B2F] text-[#F3ECE1] border-r border-[#1D3B2F] z-30">
        <div className="px-6 pt-7 pb-6 border-b border-[#F3ECE1]/10 space-y-4">
          <Link href="/" className="inline-flex items-center">
            <img
              src="/brand/logo-dark.svg"
              alt="select your clinic"
              className="h-6 w-auto"
            />
          </Link>
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span
                className="h-1.5 w-1.5 rounded-full bg-[#C4693F] motion-safe:animate-pulse"
                aria-hidden="true"
              />
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#E89A73]">
                Administration
              </p>
            </div>
            <p className="text-[12.5px] text-[#F3ECE1]/70 truncate">
              {user?.email ?? "Platform Admin"}
            </p>
          </div>
        </div>

        <nav
          aria-label="Admin sections"
          className="flex-1 px-4 py-5 space-y-6 overflow-y-auto"
        >
          {navGroups.map((group) => (
            <div key={group.heading} className="space-y-1.5">
              <p className="px-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#F3ECE1]/45">
                {group.heading}
              </p>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const active = section === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setSection(item.key)}
                      className={[
                        "relative w-full flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-[14px] transition-colors cursor-pointer text-left",
                        active
                          ? "text-[#1D3B2F] font-semibold"
                          : "text-[#F3ECE1]/80 hover:text-[#F3ECE1] font-medium",
                      ].join(" ")}
                    >
                      {active && (
                        <motion.span
                          layoutId="admin-sidebar-active"
                          transition={reduced ? { duration: 0 } : SNAPPY_SPRING}
                          className="absolute inset-0 rounded-xl bg-[#F3ECE1] shadow-xs"
                          aria-hidden="true"
                        />
                      )}
                      <span className="relative z-10 flex items-center gap-2.5">
                        <span
                          className={[
                            "h-1.5 w-1.5 rounded-full transition-all duration-200",
                            active
                              ? "bg-[#C4693F] scale-100 opacity-100"
                              : "bg-[#E89A73] scale-50 opacity-0",
                          ].join(" ")}
                          aria-hidden="true"
                        />
                        <span>{item.label}</span>
                      </span>
                      {item.count !== undefined && (
                        <span
                          className={[
                            "relative z-10 text-[12px] tabular-price px-2 py-0.5 rounded-full transition-colors",
                            active
                              ? "bg-[#1D3B2F]/10 text-[#1D3B2F]"
                              : "text-[#F3ECE1]/55",
                          ].join(" ")}
                        >
                          {item.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="px-4 py-4 border-t border-[#F3ECE1]/10 space-y-2">
          {isSuperAdmin ? (
            <Link
              href="/admin/approvals"
              className="flex items-center justify-between w-full rounded-xl bg-[#F3ECE1]/12 px-3 py-2 text-[13px] font-semibold text-[#F3ECE1] hover:bg-[#F3ECE1]/20 transition-colors"
            >
              <span>Approvals</span>
              {pendingApprovalsCount > 0 && (
                <span className="rounded-md bg-[#C4693F] px-1.5 py-0.5 text-[11px] font-semibold text-[#FFFDF8]">
                  {pendingApprovalsCount}
                </span>
              )}
            </Link>
          ) : (
            <Link
              href="/admin/my-requests"
              className="flex items-center justify-between w-full rounded-xl bg-[#F3ECE1]/12 px-3 py-2 text-[13px] font-semibold text-[#F3ECE1] hover:bg-[#F3ECE1]/20 transition-colors"
            >
              <span>My Requests</span>
              {unreadNotificationsCount > 0 && (
                <span className="rounded-md bg-[#C4693F] px-1.5 py-0.5 text-[11px] font-semibold text-[#FFFDF8]">
                  {unreadNotificationsCount}
                </span>
              )}
            </Link>
          )}
          <Link
            href="/admin/patient-preview"
            className="block w-full text-center rounded-xl bg-[#C4693F]/90 px-3 py-2 text-[13px] font-semibold text-[#FFFDF8] hover:bg-[#C4693F] transition-colors"
          >
            Patient Test Mode
          </Link>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full rounded-xl border border-[#F3ECE1]/20 px-3 py-2 text-[13px] font-semibold text-[#F3ECE1] hover:bg-[#F3ECE1]/10 transition-colors cursor-pointer"
          >
            Sign out
          </button>
        </div>
      </aside>

      {/* Mobile Header + Fluid Horizontal Section Nav */}
      <header className="sticky top-0 z-30 lg:hidden bg-[#1D3B2F] text-[#F3ECE1] safe-top-pad">
        <div className="flex h-14 items-center justify-between px-4 border-b border-[#F3ECE1]/12">
          <div className="flex items-center gap-3">
            <Link href="/" className="shrink-0">
              <img
                src="/brand/logo-dark.svg"
                alt="select your clinic"
                className="h-5 w-auto"
              />
            </Link>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#E89A73]">
              Admin
            </span>
          </div>
          <div className="flex items-center gap-2">
            {isSuperAdmin ? (
              <Link
                href="/admin/approvals"
                className="rounded-lg bg-[#F3ECE1]/15 px-2.5 py-1.5 text-[12px] font-semibold text-[#F3ECE1]"
              >
                Approvals{pendingApprovalsCount > 0 ? ` (${pendingApprovalsCount})` : ""}
              </Link>
            ) : (
              <Link
                href="/admin/my-requests"
                className="rounded-lg bg-[#F3ECE1]/15 px-2.5 py-1.5 text-[12px] font-semibold text-[#F3ECE1]"
              >
                My Requests{unreadNotificationsCount > 0 ? ` (${unreadNotificationsCount})` : ""}
              </Link>
            )}
            <Link
              href="/admin/patient-preview"
              className="rounded-lg bg-[#C4693F] px-2.5 py-1.5 text-[12px] font-semibold text-[#FFFDF8]"
            >
              Test Mode
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-lg border border-[#F3ECE1]/25 px-3 py-1.5 text-[12px] font-semibold text-[#F3ECE1]"
            >
              Sign out
            </button>
          </div>
        </div>

        <nav
          aria-label="Mobile admin sections"
          className="flex items-center gap-1 overflow-x-auto px-3 py-2 bg-[#FFFDF8] border-b border-[#1D3B2F]/12"
        >
          {navGroups
            .flatMap((g) => g.items)
            .map((item) => {
              const active = section === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setSection(item.key)}
                  className={[
                    "relative shrink-0 rounded-lg px-3 py-1.5 text-[13px] font-semibold transition-colors",
                    active
                      ? "text-[#F3ECE1]"
                      : "text-[#3F594E] hover:text-[#1D3B2F]",
                  ].join(" ")}
                >
                  {active && (
                    <motion.span
                      layoutId="admin-mobile-active"
                      transition={reduced ? { duration: 0 } : SNAPPY_SPRING}
                      className="absolute inset-0 rounded-lg bg-[#1D3B2F]"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{item.label}</span>
                </button>
              );
            })}
        </nav>
      </header>

      {/* Main Executive Canvas */}
      <main className="relative flex-1 w-full lg:pl-[256px] overflow-x-clip">
        {/* Subtle editorial sage ambient wash */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 inset-x-0 h-56 bg-gradient-to-b from-[#DDE6DB]/35 to-transparent"
        />

        <div className="relative mx-auto max-w-[1160px] px-4 py-6 md:px-10 md:py-10 space-y-8">
          {queuedApprovalBanner && (
            <div
              role="status"
              className="flex items-center justify-between gap-4 rounded-xl border border-[#C4693F]/30 bg-[#FFFDF8] px-4 py-3 text-[13.5px] text-[#1D3B2F]"
            >
              <span className="font-medium">{queuedApprovalBanner}</span>
              <button
                type="button"
                onClick={() => setQueuedApprovalBanner(null)}
                className="text-[12px] font-semibold text-[#1D3B2F]/60 hover:text-[#1D3B2F] cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Animated Section Title Row */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[#1D3B2F]/12">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={section}
                initial={reduced ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
                transition={reduced ? { duration: 0 } : { duration: 0.2 }}
              >
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#A4522C] mb-1">
                  SelectYourClinic · Platform Admin
                </p>
                <h1 className="text-[28px] md:text-[34px] font-semibold text-[#1D3B2F] leading-tight tracking-[-0.015em]">
                  {activeMeta.title}{" "}
                  <span className="font-editorial-italic text-[#C4693F] text-[1.06em]">
                    {activeMeta.accent}
                  </span>
                  <span className="text-[#C4693F]">.</span>
                </h1>
                <p className="text-[14.5px] text-[#3F594E] mt-1">
                  {activeMeta.subtitle}
                </p>
              </motion.div>
            </AnimatePresence>

            <div className="flex items-center gap-2.5 self-start sm:self-end">
              <AdminNotificationBell
                isSuperAdmin={isSuperAdmin}
                onCountsChange={handleNotificationCountsChange}
              />
              <Button
                variant="secondary"
                size="md"
                loading={refreshing}
                onClick={() => void loadCoreData()}
              >
                Refresh data
              </Button>
            </div>
          </div>

          {/* Staggered Spring Executive KPI Strip */}
          {overview && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                {
                  label: "Total users",
                  value: overview.totalUsers,
                  detail: `${overview.patientsCount} registered patients`,
                },
                {
                  label: "Verified clinics",
                  value: `${overview.verifiedClinicsCount} / ${overview.clinicsCount}`,
                  detail: "Active partner network",
                },
                {
                  label: "Matches & offers",
                  value: overview.totalMatches,
                  detail: `${overview.offersSentCount} offers · ${overview.bookedCount} booked`,
                },
                {
                  label: "Active sessions",
                  value: overview.activeSessionsCount,
                  detail: "Authenticated users",
                },
              ].map((kpi, idx) => (
                <motion.div
                  key={kpi.label}
                  initial={reduced ? false : { opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  whileHover={reduced ? { y: 0 } : { y: -3 }}
                  transition={
                    reduced
                      ? { duration: 0 }
                      : { ...SMOOTH_SPRING, delay: idx * 0.05 }
                  }
                  className="group relative overflow-hidden rounded-2xl border border-[#1D3B2F]/12 bg-[#FFFDF8] p-5 space-y-1.5 shadow-[0_6px_22px_-14px_rgba(29,59,47,0.18)] hover:border-[#1D3B2F]/25 transition-colors"
                >
                  <span
                    aria-hidden="true"
                    className="absolute top-0 inset-x-0 h-0.5 bg-[#C4693F]/0 group-hover:bg-[#C4693F]/75 transition-colors"
                  />
                  <p className="text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[#3F594E]">
                    {kpi.label}
                  </p>
                  <p className="tabular-price text-[28px] font-semibold text-[#1D3B2F] leading-none">
                    {kpi.value}
                  </p>
                  <p className="text-[12.5px] text-[#A4522C]">{kpi.detail}</p>
                </motion.div>
              ))}
            </div>
          )}

          {/* Smooth Animated Section Transition */}
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={section}
              initial={reduced ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
              transition={reduced ? { duration: 0 } : SMOOTH_SPRING}
            >
              {section === "users" && (
                <AdminUsersPanel
                  users={usersList}
                  clinics={clinics.map((c) => ({ id: c.id, name: c.name }))}
                  loading={loadingUsers}
                  onUsersChanged={() => void loadCoreData()}
                />
              )}

              {section === "clinics" && (
                <AdminClinicsPanel
                  clinics={clinics}
                  loading={loadingClinics}
                  onClinicsChanged={() => void loadCoreData()}
                />
              )}

              {section === "matches" && <AdminMatchesPanel />}

              {section === "guides" && <AdminGuidesPanel />}

              {section === "system" && <AdminSystemPanel />}

              {section === "audit" && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={actionFilter}
                        onChange={(e) => {
                          setOffset(0);
                          setActionFilter(e.target.value);
                        }}
                        placeholder="Filter by action…"
                        className="min-h-[40px] rounded-xl border border-[#1D3B2F]/18 bg-[#FFFDF8] px-3.5 text-[13.5px] text-[#1D3B2F] focus:outline-none focus:border-[#1D3B2F]"
                      />
                      <select
                        value={roleFilter}
                        onChange={(e) => {
                          setOffset(0);
                          setRoleFilter(e.target.value);
                        }}
                        className="min-h-[40px] rounded-xl border border-[#1D3B2F]/18 bg-[#FFFDF8] px-3.5 text-[13.5px] text-[#1D3B2F]"
                      >
                        <option value="">All roles</option>
                        <option value="PATIENT">PATIENT</option>
                        <option value="CLINIC_ADMIN">CLINIC_ADMIN</option>
                        <option value="CLINIC_STAFF">CLINIC_STAFF</option>
                        <option value="PATIENT_GUIDE">PATIENT_GUIDE</option>
                        <option value="PLATFORM_ADMIN">PLATFORM_ADMIN</option>
                      </select>
                    </div>

                    <Button
                      variant="secondary"
                      size="md"
                      onClick={exportAuditCsv}
                    >
                      Export CSV
                    </Button>
                  </div>

                  {loadingLogs ? (
                    <Skeleton className="h-48 w-full" />
                  ) : (
                    <Card
                      surface="warm-white"
                      className="overflow-hidden border-[#1D3B2F]/12"
                    >
                      <div className="divide-y divide-[#1D3B2F]/10">
                        {logs.map((log) => (
                          <div
                            key={log.id}
                            className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[13px] hover:bg-[#F3ECE1]/30 transition-colors"
                          >
                            <div className="flex flex-wrap items-center gap-2.5">
                              <Badge tone="neutral">{log.action}</Badge>
                              {log.actorRole && (
                                <span className="font-semibold text-[#1D3B2F]">
                                  {log.actorRole}
                                </span>
                              )}
                              <span className="text-[#3F594E]">
                                {log.resourceType}
                                {log.resourceId
                                  ? ` · ${log.resourceId.slice(0, 8)}`
                                  : ""}
                              </span>
                            </div>
                            <span className="text-[12px] text-[#3F594E] tabular-price shrink-0">
                              {new Date(log.createdAt).toLocaleString()}
                            </span>
                          </div>
                        ))}
                      </div>

                      <div className="flex items-center justify-between px-5 py-3.5 bg-[#F3ECE1]/45 border-t border-[#1D3B2F]/10 text-[13px] text-[#3F594E]">
                        <span>
                          Showing {logs.length} of {logsTotal} events
                        </span>
                        <div className="flex gap-2">
                          <Button
                            variant="secondary"
                            size="md"
                            disabled={offset === 0}
                            onClick={() =>
                              setOffset(Math.max(0, offset - limit))
                            }
                          >
                            Previous
                          </Button>
                          <Button
                            variant="secondary"
                            size="md"
                            disabled={offset + limit >= logsTotal}
                            onClick={() => setOffset(offset + limit)}
                          >
                            Next
                          </Button>
                        </div>
                      </div>
                    </Card>
                  )}
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>
    </div>
  );
}
