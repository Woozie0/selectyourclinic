"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck } from "lucide-react";
import { apiRequest } from "@/lib/api-client";

export interface AdminNotificationItem {
  id: string;
  type: "APPROVAL_REQUESTED" | "REQUEST_APPROVED" | "REQUEST_REJECTED";
  title: string;
  message: string;
  relatedApprovalId: string | null;
  readAt: string | null;
  createdAt: string;
}

interface NotificationsPayload {
  unreadCount: number;
  pendingApprovalsCount: number | null;
  items: AdminNotificationItem[];
}

function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function AdminNotificationBell({
  isSuperAdmin,
  onCountsChange,
}: {
  isSuperAdmin: boolean;
  onCountsChange?: (counts: {
    unreadCount: number;
    pendingApprovalsCount: number | null;
  }) => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AdminNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [markingAll, setMarkingAll] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const fetchNotifications = useCallback(async () => {
    try {
      const data = await apiRequest<NotificationsPayload>(
        "/api/v1/admin/notifications",
      );
      setItems(data.items);
      setUnreadCount(data.unreadCount);
      onCountsChange?.({
        unreadCount: data.unreadCount,
        pendingApprovalsCount: data.pendingApprovalsCount,
      });
    } catch {
      // Silent background poll failure
    }
  }, [onCountsChange]);

  useEffect(() => {
    void fetchNotifications();
    const interval = window.setInterval(() => {
      void fetchNotifications();
    }, 20000);

    const handleFocus = () => {
      void fetchNotifications();
    };
    window.addEventListener("focus", handleFocus);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", handleFocus);
    };
  }, [fetchNotifications]);

  useEffect(() => {
    if (!open) return;
    function handleOutsideClick(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [open]);

  async function handleNotificationClick(item: AdminNotificationItem) {
    if (!item.readAt) {
      setItems((prev) =>
        prev.map((n) =>
          n.id === item.id ? { ...n, readAt: new Date().toISOString() } : n,
        ),
      );
      setUnreadCount((c) => Math.max(0, c - 1));
      try {
        await apiRequest(`/api/v1/admin/notifications/${item.id}/read`, {
          method: "POST",
        });
      } catch {
        // Non-blocking
      }
    }
    setOpen(false);
    router.push(isSuperAdmin ? "/admin/approvals" : "/admin/my-requests");
  }

  async function handleMarkAllRead() {
    setMarkingAll(true);
    try {
      await apiRequest("/api/v1/admin/notifications/read-all", {
        method: "POST",
      });
      const now = new Date().toISOString();
      setItems((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? now })));
      setUnreadCount(0);
      onCountsChange?.({ unreadCount: 0, pendingApprovalsCount: null });
    } catch {
      // Non-blocking
    } finally {
      setMarkingAll(false);
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="Admin notifications"
        aria-expanded={open}
        className="relative inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#1D3B2F]/18 bg-[#FFFDF8] text-[#1D3B2F] hover:bg-[#F3ECE1] transition-colors cursor-pointer"
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#C4693F] px-1 text-[10px] font-semibold text-[#FFFDF8]">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl border border-[#1D3B2F]/14 bg-[#FFFDF8] shadow-lg z-50 overflow-hidden"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#1D3B2F]/10">
            <span className="text-[13.5px] font-semibold text-[#1D3B2F]">
              Notifications
            </span>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                disabled={markingAll}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-[#A8532C] hover:text-[#1D3B2F] transition-colors cursor-pointer disabled:opacity-50"
              >
                <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Mark all read</span>
              </button>
            )}
          </div>

          {items.length === 0 ? (
            <div className="px-4 py-8 text-center text-[13px] text-[#3F594E]">
              No notifications yet.
            </div>
          ) : (
            <div className="max-h-80 overflow-y-auto divide-y divide-[#1D3B2F]/10">
              {items.map((item) => {
                const unread = !item.readAt;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void handleNotificationClick(item)}
                    className={[
                      "w-full text-left px-4 py-3 transition-colors hover:bg-[#F3ECE1]/70 cursor-pointer flex items-start gap-2.5",
                      unread ? "bg-[#F3ECE1]/40" : "bg-[#FFFDF8]",
                    ].join(" ")}
                  >
                    <span
                      className={[
                        "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                        unread ? "bg-[#C4693F]" : "bg-transparent",
                      ].join(" ")}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12.5px] font-semibold text-[#1D3B2F]">
                          {item.title}
                        </span>
                        <span className="text-[11px] text-[#3F594E] shrink-0">
                          {formatRelativeTime(item.createdAt)}
                        </span>
                      </div>
                      <p className="text-[13px] leading-snug text-[#3F594E] break-words">
                        {item.message}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
