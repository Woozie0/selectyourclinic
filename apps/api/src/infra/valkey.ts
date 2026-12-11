import { Redis } from "ioredis";
import { getEnv } from "../config/env.js";

let valkeyClient: Redis | null = null;

export function getValkey(): Redis {
  if (!valkeyClient) {
    const env = getEnv();
    valkeyClient = new Redis(env.REDIS_URL, {
      family: 0,
      maxRetriesPerRequest: 2,
      enableReadyCheck: true,
      lazyConnect: false,
    });
  }
  return valkeyClient;
}

export async function pingValkey(): Promise<boolean> {
  const client = getValkey();
  const pong = await client.ping();
  return pong === "PONG";
}

export async function closeValkey(): Promise<void> {
  if (valkeyClient) {
    await valkeyClient.quit();
    valkeyClient = null;
  }
}
