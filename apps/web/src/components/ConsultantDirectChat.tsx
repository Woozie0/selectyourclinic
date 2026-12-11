"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Image as ImageIcon, Lock, Send } from "lucide-react";
import type { DentalAngle } from "@syc/shared-types";
import { Badge, Button, Card, useToast } from "@/design-system";
import { getDentalAngleLabel } from "@/features/dental-camera/protocol";
import { ApiError, apiRequest } from "@/lib/api-client";

interface GuideChatResponse {
  assignmentId: string;
  patientId: string;
  anonymizedCaseCode: string;
  messages: Array<{
    id: string;
    senderRole: string;
    isOwnMessage: boolean;
    body: string;
    attachedMedicalFileId: string | null;
    attachedDentalAngle: DentalAngle | null;
    createdAt: string;
  }>;
  sharedDentalFiles: Array<{
    id: string;
    dentalAngle: DentalAngle;
    mimeType: string;
    sizeBytes: number;
    createdAt: string;
  }>;
}

export function ConsultantDirectChat({
  assignmentId,
}: {
  assignmentId: string;
}) {
  const { pushToast } = useToast();
  const [data, setData] = useState<GuideChatResponse | null>(null);
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);

  const loadMessages = useCallback(async () => {
    try {
      const res = await apiRequest<GuideChatResponse>(
        `/api/v1/guide/assignments/${assignmentId}/messages`,
      );
      setData(res);
    } catch {
      // Handled silently if assignment switches
    }
  }, [assignmentId]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages]);

  // Live SSE updates for incoming patient messages
  useEffect(() => {
    let es: EventSource | null = null;
    let cancelled = false;
    (async () => {
      try {
        const { ticket } = await apiRequest<{ ticket: string }>(
          "/api/v1/events/ticket",
          { method: "POST" },
        );
        if (cancelled) return;
        es = new EventSource(
          `/api/v1/events/stream?ticket=${encodeURIComponent(ticket)}`,
        );
        es.addEventListener("CONSULTANT_MESSAGE_RECEIVED", () => {
          void loadMessages();
        });
      } catch {
        // Ignore
      }
    })();
    return () => {
      cancelled = true;
      es?.close();
    };
  }, [loadMessages]);

  async function onSend(e: React.FormEvent) {
    e.preventDefault();
    if (!replyText.trim()) return;
    setSending(true);
    try {
      await apiRequest(`/api/v1/guide/assignments/${assignmentId}/messages`, {
        method: "POST",
        body: { body: replyText.trim() },
      });
      setReplyText("");
      await loadMessages();
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.detail : "Failed to send reply.",
        "error",
      );
    } finally {
      setSending(false);
    }
  }

  async function openConsentedFile(fileId: string) {
    try {
      const { url } = await apiRequest<{ url: string }>(
        `/api/v1/guide/assignments/${assignmentId}/files/${fileId}/download-url`,
      );
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      pushToast(
        err instanceof ApiError
          ? err.detail
          : "Access not granted or file unavailable.",
        "error",
      );
    }
  }

  return (
    <Card surface="warm-white" className="p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[16px] font-semibold text-[#1D3B2F]">
            Direct Consultant Chat & Shared 6-Angle Photos
          </h3>
          {data && (
            <p className="text-[12px] text-[#3F594E]">
              Case {data.anonymizedCaseCode} · Encrypted with patient DEK
            </p>
          )}
        </div>
        <Badge tone="encrypted">
          Live SSE
        </Badge>
      </div>

      {/* Consented 6-Angle Dental Photos */}
      {data && data.sharedDentalFiles.length > 0 && (
        <div className="rounded-xl border border-[#1D3B2F]/12 bg-[#F3ECE1]/55 p-3 space-y-2">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-[#3F594E]">
            Consented Dental Photos ({data.sharedDentalFiles.length}) · Audited 60s links
          </p>
          <div className="flex flex-wrap gap-2">
            {data.sharedDentalFiles.map((file) => (
              <button
                key={file.id}
                type="button"
                onClick={() => void openConsentedFile(file.id)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#1D3B2F]/20 bg-[#FFFDF8] px-3 py-1.5 text-[12px] font-semibold text-[#1D3B2F] hover:border-[#C4693F] transition"
              >
                <ImageIcon className="h-3.5 w-3.5 text-[#C4693F]" aria-hidden="true" />
                {getDentalAngleLabel(file.dentalAngle)}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Messages */}
      <div className="max-h-72 overflow-y-auto space-y-2 rounded-xl bg-[#F3ECE1]/40 p-3">
        {!data || data.messages.length === 0 ? (
          <p className="text-[13px] text-[#3F594E] text-center py-4">
            No direct messages yet. Send a welcoming note to this patient.
          </p>
        ) : (
          data.messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${m.isOwnMessage ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[82%] rounded-xl px-3 py-2 text-[13px] ${
                  m.isOwnMessage
                    ? "bg-[#1D3B2F] text-[#F3ECE1]"
                    : "bg-[#FFFDF8] text-[#1D3B2F] border border-[#1D3B2F]/12"
                }`}
              >
                <p>{m.body}</p>
                {m.attachedMedicalFileId && (
                  <button
                    type="button"
                    onClick={() => void openConsentedFile(m.attachedMedicalFileId!)}
                    className="mt-1 inline-flex items-center gap-1 text-[11px] underline opacity-90"
                  >
                    <ImageIcon className="h-3 w-3" />
                    Open{" "}
                    {m.attachedDentalAngle
                      ? getDentalAngleLabel(m.attachedDentalAngle)
                      : "Photo"}
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      <form onSubmit={(e) => void onSend(e)} className="flex gap-2">
        <input
          type="text"
          value={replyText}
          onChange={(e) => setReplyText(e.target.value)}
          placeholder="Reply to patient…"
          className="flex-1 min-h-[42px] rounded-full border border-[#1D3B2F]/20 bg-[#FFFDF8] px-4 text-[14px] text-[#1D3B2F]"
        />
        <Button type="submit" size="md" loading={sending} disabled={!replyText.trim()}>
          <Send className="h-3.5 w-3.5" aria-hidden="true" />
          Reply
        </Button>
      </form>
    </Card>
  );
}
