import { createHash, randomBytes } from "node:crypto";
import type { UserRole } from "@syc/shared-types";
import { getValkey } from "../../infra/valkey.js";

export type RealtimeEventType =
  | "MATCH_UPDATED"
  | "OFFER_RECEIVED"
  | "MESSAGE_RECEIVED"
  | "CONSULTANT_MESSAGE_RECEIVED"
  | "GUIDE_ASSIGNED";

export interface RealtimeEventPayload {
  type: RealtimeEventType;
  resourceId: string;
  occurredAt: string;
  summary: Record<string, unknown>;
}

const TICKET_TTL_SECONDS = 30;

export function hashSseTicket(rawTicket: string): string {
  return createHash("sha256").update(rawTicket, "utf8").digest("hex");
}

export async function issueSseTicket(actor: {
  userId: string;
  role: UserRole;
  clinicId: string | null;
}): Promise<{ ticket: string; expiresInSeconds: number }> {
  const valkey = getValkey();
  const ticket = randomBytes(32).toString("base64url");
  const key = `sse:ticket:${hashSseTicket(ticket)}`;
  await valkey.set(key, JSON.stringify(actor), "EX", TICKET_TTL_SECONDS);
  return { ticket, expiresInSeconds: TICKET_TTL_SECONDS };
}

export async function consumeSseTicket(rawTicket: string): Promise<{
  userId: string;
  role: UserRole;
  clinicId: string | null;
} | null> {
  if (!rawTicket || rawTicket.length < 16) return null;
  const valkey = getValkey();
  const key = `sse:ticket:${hashSseTicket(rawTicket)}`;
  const raw = await valkey.getdel(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as {
      userId: string;
      role: UserRole;
      clinicId: string | null;
    };
  } catch {
    return null;
  }
}

export function userChannel(userId: string): string {
  return `syc:events:user:${userId}`;
}

export function clinicChannel(clinicId: string): string {
  return `syc:events:clinic:${clinicId}`;
}

export async function publishRealtimeEvent(params: {
  userIds?: string[];
  clinicIds?: string[];
  type: RealtimeEventType;
  resourceId: string;
  summary?: Record<string, unknown>;
}): Promise<void> {
  const valkey = getValkey();
  const payload = JSON.stringify({
    type: params.type,
    resourceId: params.resourceId,
    occurredAt: new Date().toISOString(),
    summary: params.summary ?? {},
  } satisfies RealtimeEventPayload);

  const channels = new Set<string>();
  for (const uid of params.userIds ?? []) {
    channels.add(userChannel(uid));
  }
  for (const cid of params.clinicIds ?? []) {
    channels.add(clinicChannel(cid));
  }

  await Promise.all(
    Array.from(channels).map((ch) => valkey.publish(ch, payload)),
  );
}
