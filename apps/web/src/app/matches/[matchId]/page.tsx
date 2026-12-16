"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { motion } from "framer-motion";
import { ArrowLeft, Camera, CheckCircle2, Lock, Paperclip, Send } from "lucide-react";
import type { DentalAngle } from "@syc/shared-types";
import { AppShell } from "@/components/AppShell";
import { RequirePatientAuth } from "@/components/RequirePatientAuth";
import { SecureChatPhoto } from "@/components/SecureChatPhoto";
import { Badge, Button, Card, ClinicLogo, Skeleton, useToast } from "@/design-system";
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
        err instanceof ApiError
          ? err.detail
          : "Unable to send this file.",
        "error",
      );
    } finally {
      setAttachingFile(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 md:py-10 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/matches"
            className="inline-flex items-center gap-1.5 text-[15px] font-semibold text-[#A4522C] mb-2"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to My Matches
          </Link>
          <div className="flex items-center gap-3.5">
            {matchHeader && (
              <ClinicLogo
                logoUrl={matchHeader.logoUrl}
                logoSurfaceTone={matchHeader.logoSurfaceTone}
                clinicName={matchHeader.clinicName}
                size="sm"
              />
            )}
            <div>
              <h1 className="text-[22px] md:text-[28px] font-semibold text-[#1D3B2F]">
                {matchHeader ? matchHeader.clinicName : "Secure conversation"}
                <span className="text-[#C4693F]">.</span>
              </h1>
              {matchHeader && (
                <p className="text-[13px] text-[#3F594E]">
                  {matchHeader.district}, {matchHeader.city}
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Badge tone="encrypted">Encrypted with your patient key</Badge>
          <span
            className={[
              "inline-flex items-center gap-1.5 text-[13px] font-medium px-2.5 py-1 rounded-full border",
              sseConnected
                ? "bg-[#DDE6DB] text-[#1D3B2F] border-[#1D3B2F]/15"
                : "bg-[#FFFDF8] text-[#3F594E] border-[#1D3B2F]/15",
            ].join(" ")}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                sseConnected ? "bg-[#1D3B2F]" : "bg-[#C4693F]"
              }`}
            />
            {sseConnected ? "Live" : "Connecting"}
          </span>
        </div>
      </div>

      {matchHeader &&
        !matchHeader.pricingLocked &&
        (matchHeader.offers.length > 0 ||
          (matchHeader.indicativeRange &&
            matchHeader.indicativeRange.priceMinEur !== undefined)) && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25 }}
          >
            <Card surface="soft-sage" className="p-4 md:p-5 space-y-2.5">
              {matchHeader.offers[0] ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[13px] font-bold uppercase tracking-wide text-[#1D3B2F]">
                      <CheckCircle2 className="h-4 w-4 text-[#C4693F]" aria-hidden="true" />
                      Confirmed proposal received
                    </span>
                    <span className="tabular-price text-[24px] font-extrabold text-[#1D3B2F]">
                      €{matchHeader.offers[0].confirmedPriceEur.toLocaleString("en-US")}
                    </span>
                  </div>
                  <p className="text-[14px] text-[#1D3B2F]">
                    {matchHeader.offers[0].stayDays} days ·{" "}
                    {matchHeader.offers[0].visitsCount} visits ·{" "}
                    {matchHeader.offers[0].aftercareProtocol}
                  </p>
                </>
              ) : (
                matchHeader.indicativeRange &&
                matchHeader.indicativeRange.priceMinEur !== undefined &&
                matchHeader.indicativeRange.priceMaxEur !== undefined && (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <span className="inline-flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wide text-[#A4522C]">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Pricing unlocked
                      </span>
                      <p className="text-[13px] text-[#3F594E] mt-0.5">
                        {matchHeader.indicativeRange.stayDaysMin}–
                        {matchHeader.indicativeRange.stayDaysMax} days ·{" "}
                        {matchHeader.indicativeRange.visitsCount} visits · Final
                        price confirmed directly by the clinic.
                      </p>
                    </div>
                    <div className="text-right">
                      <span className="tabular-price text-[22px] font-extrabold text-[#1D3B2F]">
                        €{matchHeader.indicativeRange.priceMinEur.toLocaleString("en-US")}{" "}
                        – €
                        {matchHeader.indicativeRange.priceMaxEur.toLocaleString("en-US")}
                      </span>
                    </div>
                  </div>
                )
              )}
            </Card>
          </motion.div>
        )}

      <Card
        surface="warm-white"
        className="p-4 md:p-6 min-h-[380px] max-h-[55dvh] overflow-y-auto space-y-3"
      >
        {loading ? (
          <div className="space-y-3">
            <Skeleton className="h-14 w-3/4" />
            <Skeleton className="h-14 w-2/3 ml-auto" />
          </div>
        ) : messages.length === 0 ? (
          <div className="py-12 text-center space-y-2 text-[#3F594E]">
            <Lock className="h-5 w-5 mx-auto text-[#1D3B2F]" />
            <p className="text-[16px]">
              Start the conversation. Every message is encrypted end-to-end with
              your personal data key.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = msg.senderRole === "PATIENT";
            return (
              <div
                key={msg.id}
                className={`flex ${isMine ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={[
                    "max-w-[82%] rounded-2xl px-4 py-3 text-[16px]",
                    isMine
                      ? "bg-[#1D3B2F] text-[#F3ECE1]"
                      : "bg-[#DDE6DB] text-[#1D3B2F]",
                  ].join(" ")}
                >
                  <p className="whitespace-pre-wrap break-words">{msg.body}</p>
                  {msg.attachedMedicalFileId && (
                    <SecureChatPhoto
                      fileId={msg.attachedMedicalFileId}
                      angle={msg.attachedDentalAngle}
                      isOwnMessage={isMine}
                    />
                  )}
                  <span
                    className={`block text-[11px] mt-1 ${
                      isMine ? "text-[#F3ECE1]/70" : "text-[#3F594E]"
                    }`}
                  >
                    {msg.senderRole.replace("_", " ")} ·{" "}
                    {new Date(msg.createdAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </Card>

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
        className="flex items-center gap-1.5 sm:gap-2 rounded-full border border-[#1D3B2F]/20 bg-[#FFFDF8] p-1.5 shadow-sm"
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
          placeholder="Write a message to the clinic…"
          aria-label="Message content"
          className="flex-1 min-w-0 min-h-[44px] bg-transparent px-2 text-[15px] text-[#1D3B2F] placeholder:text-[#3F594E]/60 focus:outline-none"
        />
        <Button type="submit" size="md" loading={sending} disabled={!draft.trim()}>
          <Send className="h-4 w-4 inline mr-1" />
          <span className="hidden sm:inline">Send</span>
        </Button>
      </form>

      {/* Fullscreen WhatsApp-style Camera Overlay right on top of Match Chat */}
      <ChatCameraModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        shareWithConsultant={false}
        onPhotosUploaded={async (photos) => {
          for (const p of photos) {
            await postMatchMessage({
              body: `Shared photo: ${getDentalAngleLabel(p.angle)}`,
              attachedMedicalFileId: p.fileId,
            });
          }
          pushToast(
            photos.length > 1
              ? `${photos.length} photos sent to the clinic.`
              : "Photo sent to the clinic.",
            "success",
          );
        }}
      />
    </div>
  );
}

export default function MatchChatPage() {
  return (
    <AppShell>
      <RequirePatientAuth>
        <MatchChatWorkspace />
      </RequirePatientAuth>
    </AppShell>
  );
}
