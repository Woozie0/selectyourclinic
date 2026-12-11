"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Compass,
  HeartHandshake,
  MessageCircleHeart,
} from "lucide-react";
import { ConsultantDirectChat } from "@/components/ConsultantDirectChat";
import { MatchEncryptedChat } from "@/components/MatchEncryptedChat";
import { PortalShell } from "@/components/PortalShell";
import { RequireRoleAuth } from "@/components/RequireRoleAuth";
import {
  Badge,
  Button,
  Card,
  ClinicLogo,
  Skeleton,
  useToast,
} from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";
import type { LogoSurfaceTone } from "@syc/shared-types";

interface GuideAssignmentListRow {
  assignmentId: string;
  patientId: string;
  preferredChannel: "IN_APP" | "CALL" | "WHATSAPP" | "PORTAL_CHAT";
  status: "ACTIVE" | "CLOSED";
  preferredLocale: string;
  countryCode: string;
  assignedAt: string;
  patientFirstName: string | null;
  treatmentIntent: string | null;
  isUnsure: boolean;
  matchesCount: number;
}

interface GuideAssignmentDetail {
  assignmentId: string;
  patientId: string;
  preferredChannel: "IN_APP" | "CALL" | "WHATSAPP" | "PORTAL_CHAT";
  status: "ACTIVE" | "CLOSED";
  preferredLocale: string;
  countryCode: string;
  assignedAt: string;
  patientFirstName: string | null;
  qualification: {
    treatmentIntent: string;
    priorities: string[];
    budgetEurMax: number | null;
    preferredTimeline: string | null;
    isUnsure: boolean;
  } | null;
  matches: Array<{
    matchId: string;
    clinicId: string;
    clinicName: string;
    clinicSlug: string;
    clinicLogoUrl: string | null;
    clinicLogoSurfaceTone: LogoSurfaceTone;
    state: string;
    suitabilityScore: number;
    updatedAt: string;
  }>;
}

const GUIDE_NAV = [
  {
    href: "/guide-portal",
    label: "Assigned Patients",
    icon: MessageCircleHeart,
    exact: true,
  },
];

export default function GuidePortalPage() {
  return (
    <RequireRoleAuth allowedRoles={["PATIENT_GUIDE"]}>
      <PortalShell
        portalLabel="Patient Guide Console"
        roleLabel="Human Guide"
        navItems={GUIDE_NAV}
      >
        <GuidePortalWorkspace />
      </PortalShell>
    </RequireRoleAuth>
  );
}

function GuidePortalWorkspace() {
  const { pushToast } = useToast();
  const [assignments, setAssignments] = useState<GuideAssignmentListRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<GuideAssignmentDetail | null>(null);
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const loadList = useCallback(async () => {
    try {
      const res = await apiRequest<{ items: GuideAssignmentListRow[] }>(
        "/api/v1/guide/assignments",
      );
      setAssignments(res.items);
      if (res.items.length > 0 && !selectedId) {
        setSelectedId(res.items[0]!.assignmentId);
      }
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setLoadingList(false);
    }
  }, [selectedId, pushToast]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    (async () => {
      try {
        const res = await apiRequest<GuideAssignmentDetail>(
          `/api/v1/guide/assignments/${selectedId}`,
        );
        if (!active) return;
        setDetail(res);
        setActiveMatchId(res.matches[0]?.matchId ?? null);
      } catch (err) {
        if (err instanceof ApiError && active) {
          pushToast(err.detail, "error");
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [selectedId, pushToast]);

  async function toggleStatus() {
    if (!detail) return;
    const nextStatus = detail.status === "ACTIVE" ? "CLOSED" : "ACTIVE";
    setUpdatingStatus(true);
    try {
      await apiRequest(`/api/v1/guide/assignments/${detail.assignmentId}/status`, {
        method: "PATCH",
        body: { status: nextStatus },
      });
      setDetail({ ...detail, status: nextStatus });
      setAssignments((prev) =>
        prev.map((a) =>
          a.assignmentId === detail.assignmentId
            ? { ...a, status: nextStatus }
            : a,
        ),
      );
      pushToast(`Assignment marked ${nextStatus}.`, "success");
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setUpdatingStatus(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[28px] md:text-[34px] font-semibold text-[#1D3B2F] leading-tight">
          Human patient{" "}
          <span className="font-editorial-italic text-[#A4522C] text-[1.06em]">
            accompaniment.
          </span>
        </h1>
        <p className="text-[15px] text-[#3F594E] mt-1">
          Free, impartial human guidance for assigned patients — especially those still exploring or comparing options.
        </p>
      </div>

      {loadingList ? (
        <div className="space-y-4">
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
      ) : assignments.length === 0 ? (
        <Card surface="warm-white" className="p-8 text-center text-[#3F594E]">
          No patient dossiers currently assigned to you.
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Assigned Dossier Queue */}
          <div className="lg:col-span-5 space-y-3">
            {assignments.map((a) => {
              const selected = a.assignmentId === selectedId;
              return (
                <button
                  key={a.assignmentId}
                  type="button"
                  onClick={() => setSelectedId(a.assignmentId)}
                  className={[
                    "w-full text-left rounded-3xl border p-4 transition-all space-y-2",
                    selected
                      ? "bg-[#FFFDF8] border-[#1D3B2F] shadow-sm"
                      : "bg-[#FFFDF8]/75 border-[#1D3B2F]/14 hover:border-[#1D3B2F]/40",
                  ].join(" ")}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        tone={a.status === "ACTIVE" ? "verified" : "neutral"}
                      >
                        {a.status}
                      </Badge>
                      {a.isUnsure && (
                        <Badge tone="featured">
                          <Compass className="h-3 w-3" aria-hidden="true" />
                          Exploring / Unsure
                        </Badge>
                      )}
                    </div>
                    <span className="text-[12px] font-semibold text-[#3F594E]">
                      {a.preferredChannel}
                    </span>
                  </div>

                  <p className="text-[17px] font-semibold text-[#1D3B2F]">
                    {a.patientFirstName
                      ? `${a.patientFirstName} · ${a.countryCode} (${a.preferredLocale.toUpperCase()})`
                      : `Assigned Patient · ${a.countryCode}`}
                  </p>
                  <p className="text-[13px] text-[#3F594E]">
                    {a.treatmentIntent
                      ? a.treatmentIntent.replace(/_/g, " ")
                      : "Initial inquiry"}{" "}
                    · {a.matchesCount}{" "}
                    {a.matchesCount === 1 ? "match" : "matches"}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Selected Dossier Workspace */}
          <div className="lg:col-span-7 space-y-5">
            {detail && (
              <>
                <Card surface="warm-white" className="p-5 md:p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <Badge
                          tone={
                            detail.status === "ACTIVE" ? "verified" : "neutral"
                          }
                        >
                          {detail.status}
                        </Badge>
                        <span className="text-[12px] font-semibold text-[#3F594E]">
                          Preferred channel: {detail.preferredChannel}
                        </span>
                      </div>
                      <h2 className="text-[22px] font-semibold text-[#1D3B2F] mt-1">
                        {detail.patientFirstName ?? "Assigned patient"} (
                        {detail.preferredLocale.toUpperCase()} · {detail.countryCode})
                      </h2>
                    </div>

                    <Button
                      type="button"
                      size="md"
                      variant="secondary"
                      loading={updatingStatus}
                      onClick={toggleStatus}
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {detail.status === "ACTIVE"
                          ? "Mark closed"
                          : "Re-open dossier"}
                      </span>
                    </Button>
                  </div>

                  {detail.qualification && (
                    <div className="rounded-2xl bg-[#F3ECE1]/65 p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
                      <div>
                        <span className="block text-[#3F594E]">Goal</span>
                        <span className="font-semibold text-[#1D3B2F]">
                          {detail.qualification.treatmentIntent.replace(/_/g, " ")}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[#3F594E]">Budget</span>
                        <span className="font-semibold text-[#1D3B2F]">
                          {detail.qualification.budgetEurMax
                            ? `Up to €${detail.qualification.budgetEurMax.toLocaleString("en-US")}`
                            : "Open / exploring"}
                        </span>
                      </div>
                      <div className="sm:col-span-2">
                        <span className="block text-[#3F594E]">Priorities</span>
                        <span className="font-semibold text-[#1D3B2F]">
                          {detail.qualification.priorities.join(", ") || "Gentle guidance"}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Patient Matches with Real ClinicLogo */}
                  <div className="space-y-2.5">
                    <p className="text-[14px] font-semibold text-[#1D3B2F] inline-flex items-center gap-1.5">
                      <HeartHandshake
                        className="h-4 w-4 text-[#C4693F]"
                        aria-hidden="true"
                      />
                      Patient clinic matches ({detail.matches.length})
                    </p>
                    {detail.matches.length === 0 ? (
                      <p className="text-[13px] text-[#3F594E]">
                        Patient has not matched with any clinics yet.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {detail.matches.map((m) => (
                          <button
                            key={m.matchId}
                            type="button"
                            onClick={() => setActiveMatchId(m.matchId)}
                            className={[
                              "text-left rounded-2xl border p-3 flex items-center gap-3 transition-colors",
                              activeMatchId === m.matchId
                                ? "border-[#1D3B2F] bg-[#F3ECE1]/60"
                                : "border-[#1D3B2F]/14 bg-[#FFFDF8] hover:border-[#1D3B2F]/40",
                            ].join(" ")}
                          >
                            <ClinicLogo
                              clinicName={m.clinicName}
                              logoUrl={m.clinicLogoUrl}
                              logoSurfaceTone={m.clinicLogoSurfaceTone}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <p className="text-[14px] font-semibold text-[#1D3B2F] truncate">
                                {m.clinicName}
                              </p>
                              <p className="text-[12px] text-[#3F594E]">
                                {m.suitabilityScore}% fit · {m.state}
                              </p>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </Card>

                <ConsultantDirectChat assignmentId={detail.assignmentId} />

                {activeMatchId && (
                  <Card surface="warm-white" className="p-5 space-y-3">
                    <h3 className="text-[17px] font-semibold text-[#1D3B2F]">
                      Encrypted support thread for selected match
                    </h3>
                    <MatchEncryptedChat
                      matchId={activeMatchId}
                      viewerRole="PATIENT_GUIDE"
                      placeholder="Write a reassuring guidance message (encrypted)…"
                    />
                  </Card>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
