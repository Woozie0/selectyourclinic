"use client";

import React, { useCallback, useEffect, useState } from "react";
import { MessageCircle, Phone, ShieldCheck } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RequirePatientAuth } from "@/components/RequirePatientAuth";
import { Badge, Button, Card, Skeleton, useToast } from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";

interface GuideAssignment {
  assignmentId: string;
  guideDisplayName: string;
  guideLanguages: string[];
  preferredChannel: "IN_APP" | "CALL" | "WHATSAPP" | "PORTAL_CHAT";
  status: "ACTIVE" | "CLOSED";
  assignedAt: string;
}

function GuideWorkspace() {
  const { pushToast } = useToast();
  const [assignment, setAssignment] = useState<GuideAssignment | null>(null);
  const [loading, setLoading] = useState(true);
  const [channel, setChannel] = useState<"IN_APP" | "CALL" | "WHATSAPP">(
    "WHATSAPP",
  );
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<{ assignment: GuideAssignment | null }>(
        "/api/v1/patients/me/guide-request",
      );
      setAssignment(res.assignment);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function requestGuide() {
    setSubmitting(true);
    try {
      const res = await apiRequest<GuideAssignment>(
        "/api/v1/patients/me/guide-request",
        {
          method: "POST",
          body: { preferredChannel: channel },
        },
      );
      setAssignment(res);
      pushToast(`Assigned to ${res.guideDisplayName}.`, "success");
    } catch (err) {
      pushToast(
        err instanceof ApiError
          ? err.detail
          : "Unable to assign a Patient Guide right now.",
        "error",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 md:py-14 space-y-6">
      <div className="space-y-2">
        <Badge tone="verified">100% free human guidance</Badge>
        <h1 className="text-[30px] md:text-[38px] font-semibold leading-tight text-[#1D3B2F]">
          Prefer to talk? A real person helps{" "}
          <span className="font-editorial-italic text-[#C4693F]">you</span>
          <span className="text-[#C4693F]">.</span>
        </h1>
        <p className="text-[17px] text-[#3F594E]">
          Our multilingual Patient Guides help you compare clinics, understand
          travel timelines, or clarify treatment questions — with zero sales
          pressure.
        </p>
      </div>

      {loading ? (
        <Skeleton className="h-56 w-full" />
      ) : assignment ? (
        <Card surface="warm-white" bestFitBadge className="p-7 space-y-5">
          <div className="flex items-center gap-4">
            <div className="relative flex h-14 w-14 items-center justify-center rounded-full bg-[#1D3B2F] text-[#F3ECE1] text-[18px] font-bold shrink-0">
              {assignment.guideDisplayName.slice(0, 2).toUpperCase()}
              <span className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full bg-[#C4693F] ring-2 ring-[#FFFDF8]" />
            </div>
            <div>
              <h2 className="text-[22px] font-semibold text-[#1D3B2F]">
                {assignment.guideDisplayName}
              </h2>
              <p className="text-[15px] text-[#3F594E]">
                Languages:{" "}
                {assignment.guideLanguages
                  .map((l) => l.toUpperCase())
                  .join(" · ")}
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-[#DDE6DB]/65 p-4 text-[15px] text-[#1D3B2F] space-y-1">
            <p>
              <strong>Active channel:</strong>{" "}
              {assignment.preferredChannel.replace("_", " ")}
            </p>
            <p className="text-[#3F594E] text-[14px]">
              Medical X-rays and photos always stay inside your encrypted Vault —
              never sent over unencrypted WhatsApp.
            </p>
          </div>
        </Card>
      ) : (
        <Card surface="warm-white" className="p-6 md:p-8 space-y-6">
          <div className="space-y-3">
            <p className="text-[16px] font-semibold text-[#1D3B2F]">
              How would you like to connect?
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(
                [
                  { id: "WHATSAPP", label: "WhatsApp", icon: MessageCircle },
                  { id: "CALL", label: "Call a guide", icon: Phone },
                  { id: "IN_APP", label: "In-app portal", icon: ShieldCheck },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                const selected = channel === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setChannel(opt.id)}
                    className={[
                      "rounded-2xl p-4 flex flex-col items-center justify-center gap-2 text-center bg-[#FFFDF8] cursor-pointer transition-colors",
                      selected
                        ? "border-2 border-[#1D3B2F]"
                        : "border border-[#1D3B2F]/18 hover:border-[#1D3B2F]/45",
                    ].join(" ")}
                  >
                    <Icon className="h-5 w-5 text-[#1D3B2F]" />
                    <span className="text-[15px] font-semibold text-[#1D3B2F]">
                      {opt.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <Button
            fullWidth
            size="lg"
            loading={submitting}
            onClick={requestGuide}
          >
            Request my free Patient Guide
          </Button>
        </Card>
      )}
    </div>
  );
}

export default function GuidePage() {
  return (
    <AppShell>
      <RequirePatientAuth>
        <GuideWorkspace />
      </RequirePatientAuth>
    </AppShell>
  );
}
