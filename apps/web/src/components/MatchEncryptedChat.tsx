"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Lock, Paperclip, Send } from "lucide-react";
import type { DentalAngle } from "@syc/shared-types";
import { Button, useToast } from "@/design-system";
import { SecureChatPhoto } from "@/components/SecureChatPhoto";
import { ChatCameraModal } from "@/features/dental-camera/ChatCameraModal";
import { getDentalAngleLabel } from "@/features/dental-camera/protocol";
import { ApiError, apiRequest } from "@/lib/api-client";

export interface EncryptedChatMessage {
  id: string;
  matchId: string;
  senderRole:
    | "PATIENT"
    | "CLINIC_ADMIN"
    | "CLINIC_STAFF"
    | "PATIENT_GUIDE"
    | "PLATFORM_ADMIN"
    | "SUPER_ADMIN";
  body: string;
  attachedMedicalFileId?: string | null;
  attachedDentalAngle?: DentalAngle | null;
  createdAt: string;
}

const SENDER_LABELS: Record<EncryptedChatMessage["senderRole"], string> = {
  PATIENT: "Patient",
  CLINIC_ADMIN: "Clinic Coordinator",
  CLINIC_STAFF: "Clinic Team",
  PATIENT_GUIDE: "Patient Guide",
  PLATFORM_ADMIN: "Platform Admin",
  SUPER_ADMIN: "Super Admin",
};

export function MatchEncryptedChat({
  matchId,
  viewerRole,
  placeholder = "Write a calm, clear message…",
}: {
  matchId: string;
  viewerRole: EncryptedChatMessage["senderRole"];
  placeholder?: string;
}) {
  const { pushToast } = useToast();
  const [messages, setMessages] = useState<EncryptedChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const attachInputRef = useRef<HTMLInputElement | null>(null);
  const isPatientViewer = viewerRole === "PATIENT";

  const loadMessages = useCallback(async () => {
    try {
      const res = await apiRequest<{ items: EncryptedChatMessage[] }>(
        `/api/v1/matches/${matchId}/messages`,
      );
      setMessages(res.items);
    } catch {
      // Ignore transient load error
    } finally {
      setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    setLoading(true);
    void loadMessages();
  }, [loadMessages]);

  // Live SSE stream via one-time 30s ticket (never JWT in query string)
  useEffect(() => {
    let closed = false;
    let source: EventSource | null = null;

    async function connectSse() {
      try {
        const ticketRes = await apiRequest<{ ticket: string }>(
          "/api/v1/events/ticket",
          { method: "POST" },
        );
        if (closed) return;
        source = new EventSource(
          `/api/v1/events/stream?ticket=${encodeURIComponent(ticketRes.ticket)}`,
        );
        source.onmessage = (event) => {
          try {
            const payload = JSON.parse(event.data) as {
              type?: string;
              summary?: { matchId?: string };
            };
            if (
              payload.type === "MESSAGE_RECEIVED" &&
              payload.summary?.matchId === matchId
            ) {
              void loadMessages();
            }
          } catch {
            // Ignore heartbeat / malformed frames
          }
        };
      } catch {
        // Non-blocking: user can still refresh or send messages normally
      }
    }

    void connectSse();
    return () => {
      closed = true;
      source?.close();
    };
  }, [matchId, loadMessages]);

  async function onSend(e: React.FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setSending(true);
    try {
      const created = await apiRequest<EncryptedChatMessage>(
        `/api/v1/matches/${matchId}/messages`,
        {
          method: "POST",
          body: { body: text },
        },
      );
      setMessages((prev) =>
        prev.some((m) => m.id === created.id) ? prev : [...prev, created],
      );
      setDraft("");
    } catch (err) {
      if (err instanceof ApiError) {
        pushToast(err.detail, "error");
      } else {
        pushToast("Unable to send message.", "error");
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-[12px] text-[#3F594E]">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <Lock className="h-3.5 w-3.5 text-[#1D3B2F]" aria-hidden="true" />
          Encrypted under patient DEK · Real-time SSE active
        </span>
      </div>

      <div className="rounded-2xl border border-[#1D3B2F]/12 bg-[#F3ECE1]/50 p-3.5 space-y-2.5 max-h-[340px] overflow-y-auto">
        {loading ? (
          <p className="text-[14px] text-[#3F594E] py-4 text-center">
            Decrypting thread…
          </p>
        ) : messages.length === 0 ? (
          <p className="text-[14px] text-[#3F594E] py-6 text-center">
            No messages yet on this match. Introduce your care coordination cleanly below.
          </p>
        ) : (
          messages.map((m) => {
            const isOwnRole =
              m.senderRole === viewerRole ||
              (viewerRole.startsWith("CLINIC_") &&
                m.senderRole.startsWith("CLINIC_"));
            return (
              <div
                key={m.id}
                className={[
                  "flex flex-col gap-1",
                  isOwnRole ? "items-end" : "items-start",
                ].join(" ")}
              >
                <span className="text-[11px] font-semibold text-[#3F594E] px-1">
                  {SENDER_LABELS[m.senderRole] ?? m.senderRole} ·{" "}
                  {new Date(m.createdAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
                <div
                  className={[
                    "max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[14px] leading-relaxed",
                    isOwnRole
                      ? "bg-[#1D3B2F] text-[#F3ECE1]"
                      : "bg-[#FFFDF8] border border-[#1D3B2F]/12 text-[#1D3B2F]",
                  ].join(" ")}
                >
                  <p className="whitespace-pre-wrap">{m.body}</p>
                  {m.attachedMedicalFileId && isPatientViewer && (
                    <SecureChatPhoto
                      fileId={m.attachedMedicalFileId}
                      angle={m.attachedDentalAngle ?? null}
                      isOwnMessage={isOwnRole}
                    />
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {isPatientViewer && (
        <input
          ref={attachInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            try {
              const form = new FormData();
              form.append("file", file, file.name);
              const uploaded = await apiRequest<{ id: string }>(
                "/api/v1/patients/me/medical-files?dentalAngle=GENERAL&shareWithConsultant=false",
                { method: "POST", body: form },
              );
              const created = await apiRequest<EncryptedChatMessage>(
                `/api/v1/matches/${matchId}/messages`,
                {
                  method: "POST",
                  body: {
                    body: `Encrypted attachment: ${file.name}`,
                    attachedMedicalFileId: uploaded.id,
                  },
                },
              );
              setMessages((prev) =>
                prev.some((m) => m.id === created.id) ? prev : [...prev, created],
              );
            } catch (err) {
              pushToast(
                err instanceof ApiError
                  ? err.detail
                  : "Unable to send this file right now.",
                "error",
              );
            }
          }}
          className="hidden"
        />
      )}

      <form onSubmit={onSend} noValidate className="flex items-center gap-2">
        {isPatientViewer && (
          <>
            <button
              type="button"
              onClick={() => attachInputRef.current?.click()}
              aria-label="Attach photo or X-ray"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#3F594E] hover:bg-[#F3ECE1] transition cursor-pointer"
            >
              <Paperclip className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setCameraOpen(true)}
              aria-label="Open camera in chat"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#1D3B2F] hover:bg-[#F3ECE1] hover:text-[#A4522C] transition cursor-pointer"
            >
              <Camera className="h-5 w-5" aria-hidden="true" />
            </button>
          </>
        )}
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={placeholder}
          maxLength={4000}
          className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3.5 text-[14px] text-[#1D3B2F] placeholder:text-[#3F594E]/60"
        />
        <Button type="submit" size="md" loading={sending} disabled={!draft.trim()}>
          <Send className="h-4 w-4" aria-hidden="true" />
          <span>Send</span>
        </Button>
      </form>

      {isPatientViewer && (
        <ChatCameraModal
          open={cameraOpen}
          onClose={() => setCameraOpen(false)}
          shareWithConsultant={false}
          onPhotosUploaded={async (photos) => {
            for (const p of photos) {
              try {
                const created = await apiRequest<EncryptedChatMessage>(
                  `/api/v1/matches/${matchId}/messages`,
                  {
                    method: "POST",
                    body: {
                      body: `Shared photo: ${getDentalAngleLabel(p.angle)}`,
                      attachedMedicalFileId: p.fileId,
                    },
                  },
                );
                setMessages((prev) =>
                  prev.some((m) => m.id === created.id)
                    ? prev
                    : [...prev, created],
                );
              } catch (err) {
                pushToast(
                  `${getDentalAngleLabel(p.angle)}: ${err instanceof ApiError ? err.detail : "Could not attach to chat."}`,
                  "error",
                );
              }
            }
          }}
        />
      )}
    </div>
  );
}
