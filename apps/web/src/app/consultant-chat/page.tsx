"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Camera,
  ExternalLink,
  MessageCircle,
  Paperclip,
  Phone,
  Send,
  ShieldCheck,
} from "lucide-react";
import type { DentalAngle } from "@syc/shared-types";
import { AppShell } from "@/components/AppShell";
import { RequirePatientAuth } from "@/components/RequirePatientAuth";
import { SecureChatPhoto } from "@/components/SecureChatPhoto";
import { Badge, Button, Card, Skeleton, useToast } from "@/design-system";
import { ChatCameraModal } from "@/features/dental-camera/ChatCameraModal";
import { getDentalAngleLabel } from "@/features/dental-camera/protocol";
import { ApiError, apiRequest } from "@/lib/api-client";

interface ConsultantThreadResponse {
  assignmentId: string;
  status: "ACTIVE" | "CLOSED";
  anonymizedCaseCode: string;
  consultant: {
    id: string;
    displayName: string;
    languages: string[];
    phoneE164: string;
    whatsappE164: string;
    whatsappDigits: string;
  };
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

export default function ConsultantChatPage() {
  return (
    <AppShell>
      <RequirePatientAuth>
        <Suspense
          fallback={
            <div className="mx-auto max-w-5xl px-4 py-8 space-y-4">
              <Skeleton className="h-10 w-64" />
              <Skeleton className="h-[460px] w-full rounded-3xl" />
            </div>
          }
        >
          <ConsultantChatWorkspace />
        </Suspense>
      </RequirePatientAuth>
    </AppShell>
  );
}

function ConsultantChatWorkspace() {
  const searchParams = useSearchParams();
  const { pushToast } = useToast();
  const [thread, setThread] = useState<ConsultantThreadResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [messageText, setMessageText] = useState("");
  const [sending, setSending] = useState(false);
  const [attachingFile, setAttachingFile] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const attachInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (searchParams.get("openCamera") === "1") {
      setCameraOpen(true);
    }
  }, [searchParams]);

  const loadThread = useCallback(async () => {
    try {
      const data = await apiRequest<ConsultantThreadResponse>(
        "/api/v1/consultant-chat/thread",
      );
      setThread(data);
    } catch (err) {
      if (err instanceof ApiError) {
        pushToast(err.detail, "error");
      }
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadThread();
  }, [loadThread]);

  // Live SSE subscription using single-use Valkey ticket
  useEffect(() => {
    let es: EventSource | null = null;
    let cancelled = false;

    async function connectSse() {
      try {
        const { ticket } = await apiRequest<{ ticket: string }>(
          "/api/v1/events/ticket",
          { method: "POST" },
        );
        if (cancelled) return;
        es = new EventSource(
          `/api/v1/events/stream?ticket=${encodeURIComponent(ticket)}`,
        );
        es.addEventListener("ready", () => {
          setSseConnected(true);
        });
        es.addEventListener("CONSULTANT_MESSAGE_RECEIVED", () => {
          void loadThread();
        });
        es.onerror = () => {
          setSseConnected(false);
        };
      } catch {
        setSseConnected(false);
      }
    }

    void connectSse();
    return () => {
      cancelled = true;
      es?.close();
    };
  }, [loadThread]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [thread?.messages.length]);

  async function sendMessage(
    e?: React.FormEvent,
    override?: { body: string; attachedMedicalFileId?: string },
  ) {
    e?.preventDefault();
    const body = (override?.body ?? messageText).trim();
    if (!body) return;

    setSending(true);
    try {
      await apiRequest("/api/v1/consultant-chat/messages", {
        method: "POST",
        body: {
          body,
          ...(override?.attachedMedicalFileId
            ? { attachedMedicalFileId: override.attachedMedicalFileId }
            : {}),
        },
      });
      if (!override) setMessageText("");
      await loadThread();
    } catch (err) {
      if (err instanceof ApiError) {
        pushToast(err.detail, "error");
      } else {
        pushToast("Unable to send message right now.", "error");
      }
    } finally {
      setSending(false);
    }
  }

  async function handleFileAttach(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setAttachingFile(true);
    try {
      const form = new FormData();
      form.append("file", file, file.name);
      const uploaded = await apiRequest<{ id: string; dentalAngle: DentalAngle }>(
        "/api/v1/patients/me/medical-files?dentalAngle=GENERAL&shareWithConsultant=true",
        {
          method: "POST",
          body: form,
        },
      );
      await sendMessage(undefined, {
        body: `Encrypted attachment: ${file.name}`,
        attachedMedicalFileId: uploaded.id,
      });
      pushToast("Photo sent encrypted.", "success");
    } catch (err) {
      pushToast(
        err instanceof ApiError
          ? err.detail
          : "Unable to send this file.",
        "error",
      );
    } finally {
      setAttachingFile(false);
    }
  }

  async function openSignedPhoto(fileId: string) {
    try {
      const { url } = await apiRequest<{ url: string }>(
        `/api/v1/patients/me/medical-files/${fileId}/download-url`,
      );
      window.open(url, "_blank", "noopener,noreferrer");
    } catch {
      pushToast("Unable to generate 60s secure link.", "error");
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-8 space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-[460px] w-full rounded-3xl" />
      </div>
    );
  }

  if (!thread) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12">
        <Card surface="warm-white" className="p-6 text-center space-y-3">
          <h1 className="text-[22px] font-semibold text-[#1D3B2F]">
            Consultant chat is temporarily unavailable
          </h1>
          <Button onClick={() => void loadThread()}>Retry</Button>
        </Card>
      </div>
    );
  }

  const whatsappUrl = `https://wa.me/${thread.consultant.whatsappDigits}?text=${encodeURIComponent(
    `Hello SelectYourClinic, my case reference is ${thread.anonymizedCaseCode}. I would like to discuss my dental clinic options.`,
  )}`;

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 md:py-10 space-y-6">
      {/* Header & Direct Phone / WhatsApp Bridge */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Badge tone="encrypted">DEK Encrypted</Badge>
            <span className="text-[12px] font-semibold text-[#3F594E]">
              Case {thread.anonymizedCaseCode} ·{" "}
              {sseConnected ? "Live" : "Synced"}
            </span>
          </div>
          <h1 className="text-[28px] md:text-[34px] font-semibold text-[#1D3B2F] leading-tight">
            {thread.consultant.displayName}
            <span className="text-[#C4693F]">.</span>
          </h1>
          <p className="text-[14px] text-[#3F594E]">
            Free human guidance ({thread.consultant.languages.join(" / ").toUpperCase()}).
            Ask questions or take a photo directly from the message bar below.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="consultant-whatsapp-link"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#1D3B2F] px-4 py-2 text-[14px] font-semibold text-[#F3ECE1] hover:bg-[#152D24] transition"
          >
            <MessageCircle className="h-4 w-4 text-[#E89A73]" aria-hidden="true" />
            Continue on WhatsApp
            <ExternalLink className="h-3.5 w-3.5 opacity-75" aria-hidden="true" />
          </a>
          <a
            href={`tel:${thread.consultant.phoneE164}`}
            data-testid="consultant-call-link"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-[#1D3B2F]/25 bg-[#FFFDF8] px-4 py-2 text-[14px] font-semibold text-[#1D3B2F] hover:border-[#1D3B2F] transition"
          >
            <Phone className="h-4 w-4 text-[#C4693F]" aria-hidden="true" />
            Call
          </a>
        </div>
      </div>

      {/* Split Layout: Live Encrypted Chat + Shared Dental Vault Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <Card
          surface="warm-white"
          className="lg:col-span-8 flex flex-col h-[560px] p-0 overflow-hidden"
        >
          {/* Messages feed */}
          <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-3">
            {thread.messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto space-y-3">
                <ShieldCheck className="h-8 w-8 text-[#C4693F]" aria-hidden="true" />
                <p className="text-[16px] font-semibold text-[#1D3B2F]">
                  Start your private conversation
                </p>
                <p className="text-[14px] text-[#3F594E]">
                  Every message and photo is encrypted with your personal key.
                  Tap the camera icon below to capture photos directly inside
                  the chat.
                </p>
              </div>
            ) : (
              thread.messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.isOwnMessage ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[82%] rounded-2xl px-4 py-3 text-[14px] leading-relaxed ${
                      msg.isOwnMessage
                        ? "bg-[#1D3B2F] text-[#F3ECE1] rounded-br-md"
                        : "bg-[#F3ECE1] text-[#1D3B2F] border border-[#1D3B2F]/10 rounded-bl-md"
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{msg.body}</p>
                    {msg.attachedMedicalFileId && (
                      <SecureChatPhoto
                        fileId={msg.attachedMedicalFileId}
                        angle={msg.attachedDentalAngle}
                        isOwnMessage={msg.isOwnMessage}
                      />
                    )}
                    <p
                      className={`mt-1.5 text-[11px] ${
                        msg.isOwnMessage
                          ? "text-[#F3ECE1]/65"
                          : "text-[#3F594E]/80"
                      }`}
                    >
                      {msg.isOwnMessage ? "You" : thread.consultant.displayName} ·{" "}
                      {new Date(msg.createdAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </p>
                  </div>
                </div>
              ))
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* WhatsApp-Style Composer (Paperclip + Camera + Input + Send) */}
          <input
            ref={attachInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            onChange={(e) => void handleFileAttach(e)}
            className="hidden"
          />
          <form
            onSubmit={(e) => void sendMessage(e)}
            noValidate
            className="border-t border-[#1D3B2F]/12 bg-[#FFFDF8] p-2.5 md:p-3.5 flex items-center gap-1.5 sm:gap-2"
          >
            <button
              type="button"
              onClick={() => attachInputRef.current?.click()}
              disabled={attachingFile}
              aria-label="Attach photo or X-ray"
              data-testid="consultant-chat-attach"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#3F594E] hover:bg-[#F3ECE1] hover:text-[#1D3B2F] transition cursor-pointer disabled:opacity-50"
            >
              <Paperclip className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setCameraOpen(true)}
              aria-label="Open camera in chat"
              data-testid="consultant-chat-camera"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#1D3B2F] hover:bg-[#F3ECE1] hover:text-[#A4522C] transition cursor-pointer"
            >
              <Camera className="h-5 w-5" aria-hidden="true" />
            </button>
            <input
              type="text"
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              placeholder="Write a message…"
              data-testid="consultant-chat-input"
              className="flex-1 min-w-0 min-h-[44px] rounded-full border border-[#1D3B2F]/20 bg-[#F3ECE1]/45 px-4 text-[15px] text-[#1D3B2F] placeholder:text-[#3F594E]/60 focus:outline-none focus:border-[#1D3B2F]"
            />
            <Button
              type="submit"
              size="md"
              loading={sending}
              disabled={!messageText.trim()}
              data-testid="consultant-chat-send"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Send</span>
            </Button>
          </form>
        </Card>

        {/* Right Column: Shared Dental Photos & Direct Line */}
        <div className="lg:col-span-4 space-y-4">
          <Card surface="warm-white" className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-[#1D3B2F]">
                Shared photos
              </h2>
              <button
                type="button"
                onClick={() => setCameraOpen(true)}
                className="text-[12px] font-semibold text-[#A4522C] hover:underline cursor-pointer"
              >
                + Take photo
              </button>
            </div>

            {thread.sharedDentalFiles.length === 0 ? (
              <p className="text-[13px] text-[#3F594E]">
                No photos shared yet. Tap the camera icon in the message bar to
                capture dental views.
              </p>
            ) : (
              <div className="space-y-2">
                {thread.sharedDentalFiles.map((file) => (
                  <button
                    key={file.id}
                    type="button"
                    onClick={() => void openSignedPhoto(file.id)}
                    className="flex w-full items-center justify-between rounded-xl border border-[#1D3B2F]/12 bg-[#F3ECE1]/50 px-3 py-2.5 text-left hover:border-[#1D3B2F]/35 transition cursor-pointer"
                  >
                    <div>
                      <p className="text-[13px] font-semibold text-[#1D3B2F]">
                        {getDentalAngleLabel(file.dentalAngle)}
                      </p>
                      <p className="text-[11px] text-[#3F594E]">
                        {Math.round(file.sizeBytes / 1024)} KB · EXIF stripped
                      </p>
                    </div>
                    <span className="text-[12px] font-semibold text-[#A4522C]">
                      View
                    </span>
                  </button>
                ))}
              </div>
            )}
          </Card>

          <Card surface="warm-white" className="p-4 space-y-2 text-[13px] text-[#3F594E]">
            <p className="font-semibold text-[#1D3B2F]">Direct consultant line</p>
            <p className="font-mono text-[#1D3B2F]">{thread.consultant.phoneE164}</p>
            <p>
              Your messages stay encrypted inside your SelectYourClinic vault.
              WhatsApp links only share your anonymous reference{" "}
              <span className="font-mono font-semibold text-[#1D3B2F]">
                {thread.anonymizedCaseCode}
              </span>
              .
            </p>
          </Card>
        </div>
      </div>

      {/* Fullscreen WhatsApp-style Camera Overlay */}
      <ChatCameraModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        shareWithConsultant
        onPhotosUploaded={async (photos) => {
          for (const p of photos) {
            await sendMessage(undefined, {
              body: `Shared photo: ${getDentalAngleLabel(p.angle)}`,
              attachedMedicalFileId: p.fileId,
            });
          }
          pushToast(
            photos.length > 1
              ? `${photos.length} photos sent in chat.`
              : "Photo sent in chat.",
            "success",
          );
        }}
      />
    </div>
  );
}
