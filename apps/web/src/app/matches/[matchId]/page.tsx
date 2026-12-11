"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Lock, Send } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RequirePatientAuth } from "@/components/RequirePatientAuth";
import { Badge, Button, Card, ClinicLogo, Skeleton, useToast } from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";

interface ChatMessage {
  id: string;
  matchId: string;
  senderRole: string;
  body: string;
  createdAt: string;
}

interface MatchHeaderInfo {
  id: string;
  clinicName: string;
  logoUrl: string | null;
  logoSurfaceTone: "LIGHT" | "DARK";
  city: string;
  district: string;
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
  const [sseConnected, setSseConnected] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const loadMessages = useCallback(async () => {
    try {
      const [msgsRes, matchesRes] = await Promise.all([
        apiRequest<{ items: ChatMessage[] }>(
          `/api/v1/matches/${matchId}/messages`,
        ),
        apiRequest<{ items: MatchHeaderInfo[] }>("/api/v1/matches/").catch(
          () => ({ items: [] }),
        ),
      ]);
      setMessages(msgsRes.items);
      const found = matchesRes.items.find((m) => m.id === matchId) ?? null;
      if (found) setMatchHeader(found);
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

  async function onSend(e: React.FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      const created = await apiRequest<ChatMessage>(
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
      pushToast(
        err instanceof ApiError ? err.detail : "Message failed to send.",
        "error",
      );
    } finally {
      setSending(false);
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

      <form onSubmit={onSend} className="flex items-center gap-3">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Write a message to the clinic…"
          aria-label="Message content"
          className="flex-1 min-h-[52px] rounded-full border border-[#1D3B2F]/25 bg-[#FFFDF8] px-5 text-[16px] text-[#1D3B2F]"
        />
        <Button type="submit" size="lg" loading={sending}>
          <Send className="h-4 w-4 inline mr-1.5" />
          Send
        </Button>
      </form>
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
