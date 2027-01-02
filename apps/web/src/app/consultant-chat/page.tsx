"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Camera,
  ExternalLink,
  Image as ImageIcon,
  Info,
  Lock,
  MessageCircle,
  Paperclip,
  Phone,
  Send,
  ShieldCheck,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { DentalAngle } from "@syc/shared-types";
import { AppShell } from "@/components/AppShell";
import { RequirePatientAuth } from "@/components/RequirePatientAuth";
import { SecureChatPhoto } from "@/components/SecureChatPhoto";
import { Button, Card, Skeleton, useToast } from "@/design-system";
import { ChatCameraModal } from "@/features/dental-camera/ChatCameraModal";
import { getDentalAngleLabel } from "@/features/dental-camera/protocol";
import { ApiError, apiRequest } from "@/lib/api-client";
import { useVoiceGuidance } from "@/lib/use-voice-guidance";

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
    <AppShell hideMobileBottomNav>
      <RequirePatientAuth>
        <Suspense
          fallback={
            <div className="mx-auto max-w-5xl px-4 py-6 space-y-4">
              <Skeleton className="h-12 w-full rounded-2xl" />
              <Skeleton className="h-[65dvh] w-full rounded-2xl" />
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
  const voice = useVoiceGuidance("en");
  const [thread, setThread] = useState<ConsultantThreadResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [messageText, setMessageText] = useState("");
  const [sending, setSending] = useState(false);
  const [attachingFile, setAttachingFile] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(false);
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
      <div className="mx-auto max-w-5xl px-4 py-6 space-y-4">
        <Skeleton className="h-12 w-full rounded-2xl" />
        <Skeleton className="h-[65dvh] w-full rounded-2xl" />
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

  const formattedConsultantPhone =
    thread.consultant.phoneE164 === "+905061763118"
      ? "+90 506 176 3118"
      : thread.consultant.phoneE164;

  const whatsappUrl = `https://wa.me/${thread.consultant.whatsappDigits}?text=${encodeURIComponent(
    `Hello SYC select your clinic, my case reference is ${thread.anonymizedCaseCode}. I would like to discuss my dental clinic options.`,
  )}`;

  const initials = thread.consultant.displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

  const detailsPanelContent = (
    <div className="space-y-4">
      <div className="rounded-2xl border border-[#1D3B2F]/12 bg-[#FFFDF8] p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[14px] font-semibold text-[#1D3B2F]">
            Shared photos ({thread.sharedDentalFiles.length})
          </h2>
          <button
            type="button"
            onClick={() => {
              setMobileDetailsOpen(false);
              setCameraOpen(true);
            }}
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
                className="flex w-full items-center justify-between rounded-xl border border-[#1D3B2F]/12 bg-[#F3ECE1]/50 px-3 py-2 text-left hover:border-[#1D3B2F]/35 transition cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <ImageIcon
                    className="h-4 w-4 shrink-0 text-[#C4693F]"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-[#1D3B2F] truncate">
                      {getDentalAngleLabel(file.dentalAngle)}
                    </p>
                    <p className="text-[11px] text-[#3F594E]">
                      {Math.round(file.sizeBytes / 1024)} KB · EXIF stripped
                    </p>
                  </div>
                </div>
                <span className="text-[12px] font-semibold text-[#A4522C] shrink-0 ml-2">
                  View
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-[#1D3B2F]/12 bg-[#FFFDF8] p-4 space-y-2.5 text-[13px] text-[#3F594E]">
        <p className="font-semibold text-[#1D3B2F]">Direct consultation line</p>
        <p className="font-mono text-[14px] font-semibold text-[#1D3B2F]">
          {formattedConsultantPhone}
        </p>
        <p>
          WhatsApp links only share your anonymous reference{" "}
          <span className="font-mono font-semibold text-[#1D3B2F]">
            {thread.anonymizedCaseCode}
          </span>
          .
        </p>
        <div className="flex items-start gap-2 rounded-xl bg-[#F3ECE1]/80 border border-[#1D3B2F]/12 p-3 text-[12.5px] leading-relaxed text-[#1D3B2F]">
          <ShieldCheck
            className="h-4 w-4 shrink-0 mt-0.5 text-[#1D3B2F]"
            aria-hidden="true"
          />
          <p>
            We do not share your name, email, or personal details with any
            clinic until you approve the match and choose that clinic. Until
            then, clinics only see your case number.
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="mx-auto flex h-[calc(100dvh-56px)] md:h-[calc(100dvh-72px)] w-full max-w-[1280px] overflow-hidden md:px-6 md:py-4 md:gap-5">
      {/* Main WhatsApp-Style Full-Height Chat Column */}
      <section className="flex flex-1 min-w-0 flex-col bg-[#FFFDF8] md:rounded-3xl md:border md:border-[#1D3B2F]/14 md:shadow-sm overflow-hidden">
        {/* 1. Fixed Top Chat Header */}
        <header className="shrink-0 flex items-center justify-between gap-2 border-b border-[#1D3B2F]/12 bg-[#FFFDF8] px-3 sm:px-4 py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link
              href="/matches"
              aria-label="Back to matches"
              className="md:hidden inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#1D3B2F] hover:bg-[#F3ECE1] transition"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Link>

            <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#1D3B2F] text-[13px] font-bold text-[#F3ECE1]">
              {initials || "SC"}
              <span
                aria-hidden="true"
                className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full ring-2 ring-[#FFFDF8] ${
                  sseConnected ? "bg-[#10B981]" : "bg-[#C4693F]"
                }`}
              />
            </div>

            <div className="min-w-0">
              <h1 className="text-[15px] sm:text-[16px] font-semibold text-[#1D3B2F] truncate leading-tight">
                {thread.consultant.displayName}
              </h1>
              <p className="text-[12px] text-[#3F594E] truncate">
                Case <span className="font-mono font-semibold">{thread.anonymizedCaseCode}</span> ·{" "}
                {sseConnected ? "Online" : "Synced"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {voice.supported && (
              <button
                type="button"
                onClick={() =>
                  voice.toggle(
                    "Voice guidance enabled. Tap the camera icon when you are ready for guided dental photos.",
                  )
                }
                aria-label={
                  voice.enabled ? "Mute voice guidance" : "Enable voice guidance"
                }
                title={voice.enabled ? "Voice guidance on" : "Voice guidance off"}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#1D3B2F]/18 bg-[#FFFDF8] text-[#1D3B2F] hover:bg-[#F3ECE1] transition cursor-pointer"
              >
                {voice.enabled ? (
                  <Volume2 className="h-4 w-4 text-[#C4693F]" aria-hidden="true" />
                ) : (
                  <VolumeX className="h-4 w-4 text-[#3F594E]" aria-hidden="true" />
                )}
              </button>
            )}
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="consultant-whatsapp-link"
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#1D3B2F] px-3 sm:px-3.5 text-[13px] font-semibold text-[#F3ECE1] hover:bg-[#152D24] transition"
            >
              <MessageCircle className="h-4 w-4 text-[#E89A73]" aria-hidden="true" />
              <span className="hidden sm:inline">WhatsApp</span>
              <ExternalLink className="hidden sm:inline h-3 w-3 opacity-75" aria-hidden="true" />
            </a>
            <a
              href={`tel:${thread.consultant.phoneE164}`}
              data-testid="consultant-call-link"
              aria-label={`Call ${formattedConsultantPhone}`}
              className="inline-flex h-9 w-9 sm:w-auto sm:px-3 items-center justify-center gap-1.5 rounded-full border border-[#1D3B2F]/20 bg-[#FFFDF8] text-[13px] font-semibold text-[#1D3B2F] hover:border-[#1D3B2F] transition"
            >
              <Phone className="h-4 w-4 text-[#C4693F]" aria-hidden="true" />
              <span className="hidden sm:inline">Call</span>
            </a>
            <button
              type="button"
              onClick={() => setMobileDetailsOpen((v) => !v)}
              aria-label="Consultation details and shared photos"
              className="lg:hidden inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#1D3B2F]/18 bg-[#F3ECE1]/60 text-[#1D3B2F] hover:bg-[#F3ECE1] transition cursor-pointer"
            >
              {mobileDetailsOpen ? (
                <X className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Info className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </header>

        {/* Mobile expandable details drawer */}
        {mobileDetailsOpen && (
          <div className="lg:hidden shrink-0 max-h-[50dvh] overflow-y-auto border-b border-[#1D3B2F]/12 bg-[#F3ECE1]/70 p-3">
            {detailsPanelContent}
          </div>
        )}

        {/* 2. Scrollable Middle Message Stream */}
        <div className="flex-1 min-h-0 overflow-y-auto bg-[#F3ECE1]/45 px-3 sm:px-5 py-3 space-y-2.5">
          {/* Compact WhatsApp-style encryption & anonymity pill */}
          <div className="flex justify-center pb-1">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#FFFDF8]/90 border border-[#1D3B2F]/10 px-3 py-1 text-[11.5px] text-[#3F594E] shadow-[0_1px_2px_rgba(29,59,47,0.04)] text-center max-w-md">
              <Lock className="h-3 w-3 shrink-0 text-[#1D3B2F]" aria-hidden="true" />
              <span>
                End-to-end encrypted · Clinics only see your case number until
                you approve a match.
              </span>
            </div>
          </div>

          {thread.messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-center max-w-sm mx-auto pt-8 pb-4 space-y-2">
              <p className="text-[15px] font-semibold text-[#1D3B2F]">
                Say hello to your dental consultant
              </p>
              <p className="text-[13.5px] text-[#3F594E] leading-relaxed">
                Ask anything about treatments or clinics, or tap the camera icon
                below to share your 6 dental photos.
              </p>
            </div>
          ) : (
            thread.messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${msg.isOwnMessage ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[84%] sm:max-w-[75%] rounded-2xl px-3.5 py-2.5 text-[14.5px] leading-relaxed shadow-[0_1px_2px_rgba(29,59,47,0.06)] ${
                    msg.isOwnMessage
                      ? "bg-[#1D3B2F] text-[#F3ECE1] rounded-br-sm"
                      : "bg-[#FFFDF8] text-[#1D3B2F] border border-[#1D3B2F]/10 rounded-bl-sm"
                  }`}
                >
                  <p className="whitespace-pre-wrap break-words">{msg.body}</p>
                  {msg.attachedMedicalFileId && (
                    <SecureChatPhoto
                      fileId={msg.attachedMedicalFileId}
                      angle={msg.attachedDentalAngle}
                      isOwnMessage={msg.isOwnMessage}
                    />
                  )}
                  <p
                    className={`mt-1 text-[10.5px] text-right ${
                      msg.isOwnMessage
                        ? "text-[#F3ECE1]/65"
                        : "text-[#3F594E]/75"
                    }`}
                  >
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

        {/* 3. Sticky Bottom Composer Bar (Always visible without scrolling) */}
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
          className="shrink-0 safe-bottom-pad border-t border-[#1D3B2F]/12 bg-[#FFFDF8] px-2.5 sm:px-3.5 py-2.5 flex items-center gap-1.5 sm:gap-2"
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
            className="flex-1 min-w-0 min-h-[42px] rounded-full border border-[#1D3B2F]/20 bg-[#F3ECE1]/45 px-4 text-[15px] text-[#1D3B2F] placeholder:text-[#3F594E]/60 focus:outline-none focus:border-[#1D3B2F]"
          />
          <button
            type="submit"
            disabled={sending || !messageText.trim()}
            aria-label="Send message"
            data-testid="consultant-chat-send"
            className="inline-flex h-10 w-10 sm:w-auto sm:px-4 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#1D3B2F] text-[14px] font-semibold text-[#F3ECE1] hover:bg-[#152D24] transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </section>

      {/* Desktop Right Column: Shared Dental Photos & Direct Consultation Line */}
      <aside className="hidden lg:block w-[330px] shrink-0 overflow-y-auto space-y-4">
        {detailsPanelContent}
      </aside>

      {/* Fullscreen WhatsApp-style Camera Overlay */}
      <ChatCameraModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        shareWithConsultant
        onPhotosUploaded={async (photos) => {
          let sentCount = 0;
          for (const p of photos) {
            try {
              await apiRequest("/api/v1/consultant-chat/messages", {
                method: "POST",
                body: {
                  body: `Shared photo: ${getDentalAngleLabel(p.angle)}`,
                  attachedMedicalFileId: p.fileId,
                },
              });
              sentCount += 1;
            } catch (err) {
              pushToast(
                `${getDentalAngleLabel(p.angle)}: ${err instanceof ApiError ? err.detail : "Could not attach to chat."}`,
                "error",
              );
            }
          }
          if (sentCount > 0) {
            await loadThread();
            pushToast(
              sentCount > 1
                ? `${sentCount} photos sent in chat.`
                : "Photo sent in chat.",
              "success",
            );
          }
        }}
      />
    </div>
  );
}
