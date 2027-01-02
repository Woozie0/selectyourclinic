"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import {
  isAdminSoundEnabled,
  playAdminNotificationChime,
  registerAdminAudioUnlock,
  setAdminSoundEnabled,
} from "@/lib/adminNotificationSound";

export interface AdminNotificationItem {
  id: string;
  type: "APPROVAL_REQUESTED" | "REQUEST_APPROVED" | "REQUEST_REJECTED";
  title: string;
  message: string;
  relatedApprovalId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface AdminRealtimeVersions {
  users: number;
  clinics: number;
  matches: number;
  approvals: number;
  myRequests: number;
}

interface AdminRealtimeContextValue {
  notifications: AdminNotificationItem[];
  unreadCount: number;
  pendingApprovalsCount: number;
  connected: boolean;
  soundEnabled: boolean;
  toggleSound: () => void;
  versions: AdminRealtimeVersions;
  markAsRead: (id: string) => Promise<void>;
  markAllRead: () => Promise<void>;
  refreshNotifications: () => Promise<void>;
}

const DEFAULT_VERSIONS: AdminRealtimeVersions = {
  users: 0,
  clinics: 0,
  matches: 0,
  approvals: 0,
  myRequests: 0,
};

const AdminRealtimeContext = createContext<AdminRealtimeContextValue | null>(
  null,
);

export function AdminRealtimeProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { isAuthenticated, user } = useAuth();
  const isAdminSession =
    isAuthenticated &&
    (user?.role === "PLATFORM_ADMIN" || user?.role === "SUPER_ADMIN") &&
    (!user.mfaRequired || user.mfaVerified);

  const [notifications, setNotifications] = useState<AdminNotificationItem[]>(
    [],
  );
  const [unreadCount, setUnreadCount] = useState(0);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0);
  const [connected, setConnected] = useState(false);
  const [soundEnabled, setSoundEnabledState] = useState(true);
  const [versions, setVersions] =
    useState<AdminRealtimeVersions>(DEFAULT_VERSIONS);

  const hasOpenedOnceRef = useRef(false);

  // Sync persisted sound preference on mount & register gesture unlock
  useEffect(() => {
    setSoundEnabledState(isAdminSoundEnabled());
    return registerAdminAudioUnlock();
  }, []);

  const toggleSound = useCallback(() => {
    setSoundEnabledState((prev) => {
      const next = !prev;
      setAdminSoundEnabled(next);
      return next;
    });
  }, []);

  const refreshNotifications = useCallback(async () => {
    if (!isAdminSession) return;
    try {
      const data = await apiRequest<{
        unreadCount: number;
        pendingApprovalsCount: number | null;
        items: AdminNotificationItem[];
      }>("/api/v1/admin/notifications");
      setNotifications(data.items);
      setUnreadCount(data.unreadCount);
      if (data.pendingApprovalsCount !== null) {
        setPendingApprovalsCount(data.pendingApprovalsCount);
      }
    } catch {
      // Silent background error
    }
  }, [isAdminSession]);

  const markAsRead = useCallback(async (id: string) => {
    setNotifications((prev) =>
      prev.map((n) =>
        n.id === id ? { ...n, readAt: n.readAt ?? new Date().toISOString() } : n,
      ),
    );
    setUnreadCount((c) => Math.max(0, c - 1));
    try {
      await apiRequest(`/api/v1/admin/notifications/${id}/read`, {
        method: "POST",
      });
    } catch {
      // Non-blocking
    }
  }, []);

  const markAllRead = useCallback(async () => {
    const now = new Date().toISOString();
    setNotifications((prev) =>
      prev.map((n) => ({ ...n, readAt: n.readAt ?? now })),
    );
    setUnreadCount(0);
    try {
      await apiRequest("/api/v1/admin/notifications/read-all", {
        method: "POST",
      });
    } catch {
      // Non-blocking
    }
  }, []);

  // Single persistent SSE connection across all /admin/* routes
  useEffect(() => {
    if (!isAdminSession) {
      setConnected(false);
      return;
    }

    // Initial silent fetch (NEVER plays sound)
    void refreshNotifications();

    const es = new EventSource("/api/v1/admin/events", {
      withCredentials: true,
    });

    es.addEventListener("ready", () => {
      setConnected(true);
      if (hasOpenedOnceRef.current) {
        // Reconnected after sleep/drop -> silently resync state
        void refreshNotifications();
        setVersions((v) => ({
          users: v.users + 1,
          clinics: v.clinics + 1,
          matches: v.matches + 1,
          approvals: v.approvals + 1,
          myRequests: v.myRequests + 1,
        }));
      }
      hasOpenedOnceRef.current = true;
    });

    es.addEventListener("notification_created", (evt) => {
      try {
        const data = JSON.parse((evt as MessageEvent).data) as {
          notification?: AdminNotificationItem;
        };
        const notif = data.notification;
        if (!notif) return;

        let isNew = false;
        setNotifications((prev) => {
          if (prev.some((n) => n.id === notif.id)) return prev;
          isNew = true;
          return [notif, ...prev].slice(0, 30);
        });

        // Play custom chime strictly on live incoming SSE notifications
        playAdminNotificationChime();
        setUnreadCount((c) => c + (isNew ? 1 : 0));
        // Also refresh counts accurately in background
        void refreshNotifications();
      } catch {
        // Ignore malformed frame
      }
    });

    es.addEventListener("approvals_updated", () => {
      setVersions((v) => ({ ...v, approvals: v.approvals + 1 }));
      void refreshNotifications();
    });

    es.addEventListener("my_requests_updated", () => {
      setVersions((v) => ({ ...v, myRequests: v.myRequests + 1 }));
    });

    es.addEventListener("users_updated", () => {
      setVersions((v) => ({ ...v, users: v.users + 1 }));
    });

    es.addEventListener("clinics_updated", () => {
      setVersions((v) => ({ ...v, clinics: v.clinics + 1 }));
    });

    es.addEventListener("matches_updated", () => {
      setVersions((v) => ({ ...v, matches: v.matches + 1 }));
    });

    es.onerror = () => {
      setConnected(false);
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void refreshNotifications();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    // Light 60s fallback poll ONLY when SSE is disconnected
    const fallbackInterval = window.setInterval(() => {
      if (es.readyState !== EventSource.OPEN) {
        void refreshNotifications();
      }
    }, 60000);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.clearInterval(fallbackInterval);
      es.close();
      setConnected(false);
    };
  }, [isAdminSession, refreshNotifications]);

  return (
    <AdminRealtimeContext.Provider
      value={{
        notifications,
        unreadCount,
        pendingApprovalsCount,
        connected,
        soundEnabled,
        toggleSound,
        versions,
        markAsRead,
        markAllRead,
        refreshNotifications,
      }}
    >
      {children}
    </AdminRealtimeContext.Provider>
  );
}

export function useAdminRealtime(): AdminRealtimeContextValue {
  const ctx = useContext(AdminRealtimeContext);
  if (!ctx) {
    return {
      notifications: [],
      unreadCount: 0,
      pendingApprovalsCount: 0,
      connected: false,
      soundEnabled: true,
      toggleSound: () => {},
      versions: DEFAULT_VERSIONS,
      markAsRead: async () => {},
      markAllRead: async () => {},
      refreshNotifications: async () => {},
    };
  }
  return ctx;
}
