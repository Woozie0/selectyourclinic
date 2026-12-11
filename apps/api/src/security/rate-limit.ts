import type { FastifyReply } from "fastify";
import type { Redis } from "ioredis";
import { TooManyRequestsError } from "./errors.js";

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetSeconds: number;
}

/**
 * Atomic fixed/sliding window rate limiter backed by Valkey.
 */
export async function checkRateLimit(
  valkey: Redis,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  const fullKey = `rl:${key}`;
  const tx = valkey.multi();
  tx.incr(fullKey);
  tx.ttl(fullKey);
  const res = await tx.exec();

  const count = Number(res?.[0]?.[1] ?? 1);
  let ttl = Number(res?.[1]?.[1] ?? -1);

  if (ttl < 0) {
    await valkey.expire(fullKey, windowSeconds);
    ttl = windowSeconds;
  }

  return {
    allowed: count <= limit,
    limit,
    remaining: Math.max(0, limit - count),
    resetSeconds: Math.max(1, ttl),
  };
}

export function applyRateLimitHeaders(
  reply: FastifyReply,
  result: RateLimitResult,
): void {
  reply.header("RateLimit-Limit", result.limit);
  reply.header("RateLimit-Remaining", result.remaining);
  reply.header("RateLimit-Reset", result.resetSeconds);
}

export async function enforceRateLimit(
  valkey: Redis,
  reply: FastifyReply,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<void> {
  const res = await checkRateLimit(valkey, key, limit, windowSeconds);
  applyRateLimitHeaders(reply, res);
  if (!res.allowed) {
    throw new TooManyRequestsError(
      `Rate limit exceeded. Retry in ${res.resetSeconds}s`,
    );
  }
}

// Account brute-force lockout per email blind index
const LOCKOUT_MAX_FAILURES = 5;
const LOCKOUT_WINDOW_SECONDS = 300; // 5 min progressive lockout

export async function isAccountLocked(
  valkey: Redis,
  emailBlindIdx: string,
): Promise<boolean> {
  const lockVal = await valkey.get(`auth:lock:${emailBlindIdx}`);
  return lockVal !== null;
}

export async function recordLoginFailure(
  valkey: Redis,
  emailBlindIdx: string,
): Promise<number> {
  const failKey = `auth:fail:${emailBlindIdx}`;
  const count = await valkey.incr(failKey);
  if (count === 1) {
    await valkey.expire(failKey, LOCKOUT_WINDOW_SECONDS);
  }
  if (count >= LOCKOUT_MAX_FAILURES) {
    const lockDuration = Math.min(
      3600,
      LOCKOUT_WINDOW_SECONDS * Math.pow(2, count - LOCKOUT_MAX_FAILURES),
    );
    await valkey.set(`auth:lock:${emailBlindIdx}`, "1", "EX", lockDuration);
  }
  return count;
}

export async function clearLoginFailures(
  valkey: Redis,
  emailBlindIdx: string,
): Promise<void> {
  await valkey.del(`auth:fail:${emailBlindIdx}`, `auth:lock:${emailBlindIdx}`);
}
