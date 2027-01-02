"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Bell, CheckCheck, MessageSquare } from "lucide-react";
import { apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

interface InboxNotification {
  id: string;
  title: string;
  body: string;
  href: string;
  createdAt: string;
  read: boolean;
}

export function NotificationBell() {
  const { isAuthenticated, user } = useAuth();
  const reduced = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<InboxNotification[]>([]);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Hydrate recent real activity from existing patient matches/offers on mount
  useEffect(() => {
    if (!isAuthenticated || user?.role !== "PATIENT") return;
    let active = true;
    apiRequest<{
      items: Array<{
        id: string;
        clinicName: string;
        state: string;
        offers?: Array<{ id: string; createdAt: string }>;
      }>;
    }>("/api/v1/matches/")
      .then((res) => {
        if (!active) return;
        const seeded: InboxNotification[] = [];
        for (const m of res.items.slice(0, 6)) {
          if (m.offers && m.offers.length > 0) {
            seeded.push({
              id: `offer-${m.offers[0]!.id}`,
              title: `${m.clinicName} sent a treatment plan`,
              body: "Open to review your consultation plan and pricing.",
              href: `/matches/${m.id}`,
              createdAt: new Date(m.offers[0]!.createdAt).toLocaleDateString(),
              read: true,
            });
          } else if (m.state === "MATCHED" || m.state === "CONSULTATION_BOOKED") {
            seeded.push({
              id: `match-${m.id}`,
              title: `Active match with ${m.clinicName}`,
              body: "Encrypted clinic chat is open.",
              href: `/matches/${m.id}`,
              createdAt: "Active",
              read: true,
            });
          }
        }
        if (seeded.length > 0) {
          setItems((prev) => {
            const existingIds = new Set(prev.map((p) => p.id));
            return [
              ...prev,
              ...seeded.filter((s) => !existingIds.has(s.id)),
            ].slice(0, 12);
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isAuthenticated, user?.role]);

  // Close popover when clicking outside
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  // Listen to live SSE notifications when signed in
  useEffect(() => {
    if (!isAuthenticated) return;
    let es: EventSource | null = null;
    let disposed = false;

    async function connect() {
      try {
        const { ticket } = await apiRequest<{ ticket: string }>(
          "/api/v1/events/ticket",
          { method: "POST" },
        );
        if (disposed) return;
        es = new EventSource(
          `/api/v1/events/stream?ticket=${encodeURIComponent(ticket)}`,
        );

        es.addEventListener("MESSAGE_RECEIVED", () => {
          if (disposed) return;
          setItems((prev) => [
            {
              id: `msg-${Date.now()}`,
              title: "New message",
              body: "A matched clinic replied in your conversation.",
              href: "/matches",
              createdAt: new Date().toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              }),
              read: false,
            },
            ...prev.slice(0, 14),
          ]);
        });

        es.addEventListener("OFFER_RECEIVED", () => {
          if (disposed) return;
          setItems((prev) => [
            {
              id: `offer-${Date.now()}`,
              title: "Treatment plan ready",
              body: "A matched clinic sent your consultation plan and price.",
              href: "/matches",
              createdAt: new Date().toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              }),
              read: false,
            },
            ...prev.slice(0, 14),
          ]);
        });
      } catch {
        // Non-blocking: SSE reconnects on active pages
      }
    }

    void connect();
    return () => {
      disposed = true;
      es?.close();
    };
  }, [isAuthenticated]);

  if (!isAuthenticated) return null;

  const unreadCount = items.filter((i) => !i.read).length;

  function markAllRead() {
    setItems((prev) => prev.map((i) => ({ ...i, read: true })));
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={
          unreadCount > 0
            ? `Notifications (${unreadCount} unread)`
            : "Notifications"
        }
        aria-expanded={open}
        className="relative flex h-10 w-10 items-center justify-center rounded-full border border-[#1D3B2F]/18 bg-[#FFFDF8] text-[#1D3B2F] hover:border-[#1D3B2F] transition-colors cursor-pointer"
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#C4693F] px-1 text-[10px] font-bold text-[#FFFDF8]">
            {unreadCount}
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={reduced ? false : { opacity: 0, y: 8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.97 }}
            transition={{ duration: 0.18 }}
            className="absolute right-0 mt-2 w-80 max-w-[90vw] rounded-2xl border border-[#1D3B2F]/14 bg-[#FFFDF8] shadow-lg overflow-hidden z-50"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#1D3B2F]/10 bg-[#F3ECE1]/55">
              <span className="text-[13px] font-bold text-[#1D3B2F]">
                Notifications
              </span>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={markAllRead}
                  className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#A4522C] hover:underline cursor-pointer"
                >
                  <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Mark all read</span>
                </button>
              )}
            </div>

            {items.length === 0 ? (
              <div className="px-4 py-7 text-center space-y-1">
                <p className="text-[14px] font-medium text-[#1D3B2F]">
                  You&apos;re all caught up
                </p>
                <p className="text-[12.5px] text-[#3F594E]">
                  New clinic replies and post-consultation plans appear here in
                  real time.
                </p>
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto divide-y divide-[#1D3B2F]/10">
                {items.map((item) => (
                  <Link
                    key={item.id}
                    href={item.href}
                    onClick={() => {
                      setItems((prev) =>
                        prev.map((x) =>
                          x.id === item.id ? { ...x, read: true } : x,
                        ),
                      );
                      setOpen(false);
                    }}
                    className={[
                      "block px-4 py-3 hover:bg-[#F3ECE1]/55 transition-colors",
                      !item.read ? "bg-[#DDE6DB]/30" : "",
                    ].join(" ")}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#1D3B2F]">
                        <MessageSquare
                          className="h-3.5 w-3.5 text-[#C4693F] shrink-0"
                          aria-hidden="true"
                        />
                        {item.title}
                      </span>
                      <span className="text-[11px] text-[#3F594E] shrink-0">
                        {item.createdAt}
                      </span>
                    </div>
                    <p className="text-[12.5px] text-[#3F594E] mt-0.5">
                      {item.body}
                    </p>
                  </Link>
                ))}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
