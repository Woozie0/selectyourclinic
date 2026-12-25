import { Redis } from "@upstash/redis";

/**
 * Shared Upstash Redis client (HTTP-based, serverless & edge safe).
 * Reads UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN from environment.
 */
export const redis = Redis.fromEnv();
