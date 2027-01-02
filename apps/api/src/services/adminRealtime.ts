import { EventEmitter } from "node:events";

export type AdminRealtimeAudience =
  | "SUPER_ADMIN"
  | "ALL_ADMINS"
  | { userId: string };

export type AdminRealtimeEventType =
  | "notification_created"
  | "approvals_updated"
  | "my_requests_updated"
  | "users_updated"
  | "clinics_updated"
  | "matches_updated";

export interface AdminRealtimeEvent {
  audience: AdminRealtimeAudience;
  type: AdminRealtimeEventType;
  payload?: Record<string, unknown>;
  timestamp?: string;
}

class AdminRealtimeBus extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(500);
  }
}

export const adminEventBus = new AdminRealtimeBus();

export function emitAdminEvent(event: AdminRealtimeEvent): void {
  adminEventBus.emit("admin_event", {
    ...event,
    timestamp: event.timestamp ?? new Date().toISOString(),
  } satisfies AdminRealtimeEvent);
}

/**
 * Strictly determines whether an authenticated admin subscriber is authorized
 * to receive a given real-time event.
 */
export function canReceiveAdminEvent(
  subscriber: { userId: string; role: "PLATFORM_ADMIN" | "SUPER_ADMIN" },
  event: AdminRealtimeEvent,
): boolean {
  if (event.audience === "SUPER_ADMIN") {
    return subscriber.role === "SUPER_ADMIN";
  }
  if (event.audience === "ALL_ADMINS") {
    return (
      subscriber.role === "SUPER_ADMIN" || subscriber.role === "PLATFORM_ADMIN"
    );
  }
  if (typeof event.audience === "object" && "userId" in event.audience) {
    return event.audience.userId === subscriber.userId;
  }
  return false;
}
