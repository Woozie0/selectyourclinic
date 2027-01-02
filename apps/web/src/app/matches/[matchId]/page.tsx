"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  Camera,
  FileText,
  Lock,
  Paperclip,
  Send,
  X,
} from "lucide-react";
import type { DentalAngle } from "@syc/shared-types";
import { AppShell } from "@/components/AppShell";
import { BlurredPriceReveal } from "@/components/BlurredPriceReveal";
import { RequirePatientAuth } from "@/components/RequirePatientAuth";
import { SecureChatPhoto } from "@/components/SecureChatPhoto";
import { TreatmentJourneyTracker } from "@/components/TreatmentJourneyTracker";
import { VisualDentalPlan } from "@/components/VisualDentalPlan";
import { ClinicLogo, Skeleton, useToast } from "@/design-system";
import { ChatCameraModal } from "@/features/dental-camera/ChatCameraModal";
import { getDentalAngleLabel } from "@/features/dental-camera/protocol";
import { ApiError, apiRequest } from "@/lib/api-client";

interface ChatMessage {
  id: string;
  matchId: string;
  senderRole: string;
  body: string;
  attachedMedicalFileId: string | null;
  attachedDentalAngle: DentalAngle | null;
  createdAt: string;
}

interface MatchHeaderInfo {
  id: string;
  clinicName: string;
  logoUrl: string | null;
  logoSurfaceTone: "LIGHT" | "DARK";
  city: string;
  district: string;
  state: string;
  pricingLocked: boolean;
  indicativeRange: {
    pricingLocked: boolean;
    priceMinEur?: number;
    priceMaxEur?: number;
    stayDaysMin: number;
    stayDaysMax: number;
    visitsCount: number;
    remoteAftercareIncluded: boolean;
  } | null;
  offers: Array<{
    id: string;
    confirmedPriceEur: number;
    stayDays: number;
    visitsCount: number;
    inclusions: string[];
    aftercareProtocol: string;
    clinicMessage: string;
    createdAt: string;
  }>;
}

function MatchChatWorkspace() {
  const params = useParams<{ matchId: string }>();
  const matchId = params.matchId;
  const { pushToast } = useToast();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [matchHeader, setMatchHeader] = useState<MatchHeaderInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [attachingFile, setAttachingFile] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [mobilePlanOpen, setMobilePlanOpen] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const attachInputRef = useRef<HTMLInputElement | null>(null);

  const loadMessages = useCallback(async () => {
    try {
      const [msgsRes, matchDetail] = await Promise.all([
        apiRequest<{ items: ChatMessage[] }>(
          `/api/v1/matches/${matchId}/messages`,
        ),
        apiRequest<MatchHeaderInfo>(`/api/v1/matches/${matchId}`).catch(
          () => null,
        ),
      ]);
      setMessages(msgsRes.items);
      if (matchDetail) setMatchHeader(matchDetail);
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.detail : "Could not load messages.",
        "error",
      );
    } finally {
      setLoading(false);
    }
  }, [matchId, pushToast]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  // Connect real-time SSE via single-use ticket (POST /api/v1/events/ticket)
  useEffect(() => {
    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    async function connectSse() {
      try {
        const { ticket } = await apiRequest<{
          ticket: string;
          expiresInSeconds: number;
        }>("/api/v1/events/ticket", { method: "POST" });

        if (disposed) return;
        es = new EventSource(
          `/api/v1/events/stream?ticket=${encodeURIComponent(ticket)}`,
        );

        es.addEventListener("ready", () => {
          if (!disposed) setSseConnected(true);
        });

        es.addEventListener("MESSAGE_RECEIVED", () => {
          void loadMessages();
        });

        es.addEventListener("OFFER_RECEIVED", () => {
          pushToast("You received a new confirmed clinic offer.", "success");
          void loadMessages();
        });

        es.onerror = () => {
          if (disposed) return;
          setSseConnected(false);
          es?.close();
          reconnectTimer = setTimeout(() => {
            void connectSse();
          }, 4000);
        };
      } catch {
        if (!disposed) {
          setSseConnected(false);
          reconnectTimer = setTimeout(() => {
            void connectSse();
          }, 5000);
        }
      }
    }

    void connectSse();

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      es?.close();
    };
  }, [loadMessages, pushToast]);

  async function postMatchMessage(payload: {
    body: string;
    attachedMedicalFileId?: string;
  }) {
    const created = await apiRequest<ChatMessage>(
      `/api/v1/matches/${matchId}/messages`,
      {
        method: "POST",
        body: payload,
      },
    );
    setMessages((prev) =>
      prev.some((m) => m.id === created.id) ? prev : [...prev, created],
    );
  }

  async function onSend(e: React.FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      await postMatchMessage({ body: text });
      setDraft("");
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.detail : "Unable to send message.",
        "error",
      );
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
        "/api/v1/patients/me/medical-files?dentalAngle=GENERAL&shareWithConsultant=false",
        { method: "POST", body: form },
      );
      await postMatchMessage({
        body: `Encrypted attachment: ${file.name}`,
        attachedMedicalFileId: uploaded.id,
      });
      pushToast("Photo sent in chat.", "success");
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.detail : "Unable to send this file.",
        "error",
      );
    } finally {
      setAttachingFile(false);
    }
  }

  const clinicDisplayName = matchHeader?.clinicName ?? "Clinic";

  const planSidebarContent = matchHeader ? (
    <div className="space-y-4">
      {matchHeader.pricingLocked || matchHeader.offers.length === 0 ? (
        <BlurredPriceReveal
          variant="card"
          matchState={matchHeader.state}
          caption="Personalized plan & price revealed after your consultation"
        />
      ) : (
        <>
          {matchHeader.offers[0] && (
            <VisualDentalPlan
              offer={matchHeader.offers[0]}
              clinicName={matchHeader.clinicName}
            />
          )}
          <TreatmentJourneyTracker
            matchId={matchHeader.id}
            clinicName={matchHeader.clinicName}
            matchState={matchHeader.state}
            stayDays={matchHeader.offers[0]?.stayDays}
            visitsCount={matchHeader.offers[0]?.visitsCount}
            aftercareProtocol={matchHeader.offers[0]?.aftercareProtocol}
          />
        </>
      )}
    </div>
  ) : null;

  return (
    <div className="mx-auto flex h-[calc(100dvh-56px)] md:h-[calc(100dvh-72px)] w-full max-w-[1280px] overflow-hidden md:px-6 md:py-4 md:gap-5">
      {/* Main Full-Height Chat Column */}
      <section className="flex flex-1 min-w-0 flex-col bg-[#FFFDF8] md:rounded-3xl md:border md:border-[#1D3B2F]/14 md:shadow-sm overflow-hidden">
        {/* 1. Fixed Top Chat Header */}
        <header className="shrink-0 flex items-center justify-between gap-2 border-b border-[#1D3B2F]/12 bg-[#FFFDF8] px-3 sm:px-4 py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link
              href="/matches"
              aria-label="Back to matches"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#1D3B2F] hover:bg-[#F3ECE1] transition"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Link>

            {matchHeader && (
              <ClinicLogo
                logoUrl={matchHeader.logoUrl}
                logoSurfaceTone={matchHeader.logoSurfaceTone}
                clinicName={matchHeader.clinicName}
                size="sm"
              />
            )}

            <div className="min-w-0">
              <h1 className="text-[15px] sm:text-[16px] font-semibold text-[#1D3B2F] truncate leading-tight">
                {clinicDisplayName}
              </h1>
              <p className="text-[12px] text-[#3F594E] truncate">
                {matchHeader
                  ? `${matchHeader.district}, ${matchHeader.city} · `
                  : ""}
                {sseConnected ? "Online" : "Synced"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {matchHeader && (
              <button
                type="button"
                onClick={() => setMobilePlanOpen((v) => !v)}
                aria-label="Toggle treatment plan and pricing"
                className="lg:hidden inline-flex h-9 items-center gap-1.5 rounded-full border border-[#1D3B2F]/18 bg-[#F3ECE1]/60 px-3 text-[12.5px] font-semibold text-[#1D3B2F] hover:bg-[#F3ECE1] transition cursor-pointer"
              >
                {mobilePlanOpen ? (
                  <>
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Close</span>
                  </>
                ) : (
                  <>
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Plan</span>
                  </>
                )}
              </button>
            )}
          </div>
        </header>

        {/* Mobile Collapsible Plan / Pricing Drawer */}
        {mobilePlanOpen && planSidebarContent && (
          <div className="lg:hidden shrink-0 max-h-[52dvh] overflow-y-auto border-b border-[#1D3B2F]/12 bg-[#F3ECE1]/70 p-3">
            {planSidebarContent}
          </div>
        )}

        {/* 2. Scrollable Middle Message Stream */}
        <div className="flex-1 min-h-0 overflow-y-auto bg-[#F3ECE1]/45 px-3 sm:px-5 py-3 space-y-2.5">
          <div className="flex justify-center pb-1">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#FFFDF8]/90 border border-[#1D3B2F]/10 px-3 py-1 text-[11.5px] text-[#3F594E] shadow-[0_1px_2px_rgba(29,59,47,0.04)] text-center max-w-md">
              <Lock className="h-3 w-3 shrink-0 text-[#1D3B2F]" aria-hidden="true" />
              <span>End-to-end encrypted with your personal key.</span>
            </div>
          </div>

          {loading ? (
            <div className="space-y-3 py-4">
              <Skeleton className="h-14 w-3/4 rounded-2xl" />
              <Skeleton className="h-14 w-2/3 ml-auto rounded-2xl" />
            </div>
          ) : messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-center max-w-sm mx-auto pt-8 pb-4 space-y-2">
              <p className="text-[15px] font-semibold text-[#1D3B2F]">
                Start your conversation with {clinicDisplayName}
              </p>
              <p className="text-[13.5px] text-[#3F594E] leading-relaxed">
                Ask questions about your treatment plan or share dental photos
                using the camera icon below.
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const isMine = msg.senderRole === "PATIENT";
              const incomingSenderName =
                msg.senderRole === "PATIENT_GUIDE"
                  ? "Patient Guide"
                  : clinicDisplayName;
              return (
                <div
                  key={msg.id}
                  className={`flex ${isMine ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={[
                      "max-w-[84%] sm:max-w-[75%] rounded-2xl px-3.5 py-2.5 text-[14.5px] leading-relaxed shadow-[0_1px_2px_rgba(29,59,47,0.06)]",
                      isMine
                        ? "bg-[#1D3B2F] text-[#F3ECE1] rounded-br-sm"
                        : "bg-[#FFFDF8] text-[#1D3B2F] border border-[#1D3B2F]/10 rounded-bl-sm",
                    ].join(" ")}
                  >
                    {!isMine && (
                      <p className="text-[11.5px] font-semibold text-[#A4522C] mb-0.5">
                        {incomingSenderName}
                      </p>
                    )}
                    <p className="whitespace-pre-wrap break-words">{msg.body}</p>
                    {msg.attachedMedicalFileId && (
                      <SecureChatPhoto
                        fileId={msg.attachedMedicalFileId}
                        angle={msg.attachedDentalAngle}
                        isOwnMessage={isMine}
                      />
                    )}
                    <p
                      className={`mt-1 text-[10.5px] text-right ${
                        isMine ? "text-[#F3ECE1]/65" : "text-[#3F594E]/75"
                      }`}
                    >
                      {new Date(msg.createdAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </p>
                  </div>
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        {/* 3. Sticky Bottom Composer Bar */}
        <input
          ref={attachInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          onChange={(e) => void handleFileAttach(e)}
          className="hidden"
        />
        <form
          onSubmit={onSend}
          noValidate
          className="shrink-0 safe-bottom-pad border-t border-[#1D3B2F]/12 bg-[#FFFDF8] px-2.5 sm:px-3.5 py-2.5 flex items-center gap-1.5 sm:gap-2"
        >
          <button
            type="button"
            onClick={() => attachInputRef.current?.click()}
            disabled={attachingFile}
            aria-label="Attach photo or X-ray"
            data-testid="match-chat-attach"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#3F594E] hover:bg-[#F3ECE1] hover:text-[#1D3B2F] transition cursor-pointer disabled:opacity-50"
          >
            <Paperclip className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setCameraOpen(true)}
            aria-label="Open camera in chat"
            data-testid="match-chat-camera"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#1D3B2F] hover:bg-[#F3ECE1] hover:text-[#A4522C] transition cursor-pointer"
          >
            <Camera className="h-5 w-5" aria-hidden="true" />
          </button>
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={`Write to ${clinicDisplayName}…`}
            aria-label="Message content"
            className="flex-1 min-w-0 min-h-[42px] rounded-full border border-[#1D3B2F]/20 bg-[#F3ECE1]/45 px-4 text-[15px] text-[#1D3B2F] placeholder:text-[#3F594E]/60 focus:outline-none focus:border-[#1D3B2F]"
          />
          <button
            type="submit"
            disabled={sending || !draft.trim()}
            aria-label="Send message"
            className="inline-flex h-10 w-10 sm:w-auto sm:px-4 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#1D3B2F] text-[14px] font-semibold text-[#F3ECE1] hover:bg-[#152D24] transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </section>

      {/* Desktop Right Side Panel: Plan & Clinic Summary */}
      {planSidebarContent && (
        <aside className="hidden lg:block w-[360px] shrink-0 overflow-y-auto space-y-4">
          {planSidebarContent}
        </aside>
      )}

      {/* Fullscreen Camera Overlay right on top of Match Chat */}
      <ChatCameraModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        shareWithConsultant={false}
        onPhotosUploaded={async (photos) => {
          let sentCount = 0;
          for (const p of photos) {
            try {
              await postMatchMessage({
                body: `Shared photo: ${getDentalAngleLabel(p.angle)}`,
                attachedMedicalFileId: p.fileId,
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
            pushToast(
              sentCount > 1
                ? `${sentCount} photos sent to ${clinicDisplayName}.`
                : `Photo sent to ${clinicDisplayName}.`,
              "success",
            );
          }
        }}
      />
    </div>
  );
}

export default function MatchChatPage() {
  return (
    <AppShell hideMobileBottomNav>
      <RequirePatientAuth>
        <MatchChatWorkspace />
      </RequirePatientAuth>
    </AppShell>
  );
}
