import type { FastifyRequest } from "fastify";
import geoip from "geoip-lite";
import { UAParser } from "ua-parser-js";

export type ClientDeviceType = "mobile" | "tablet" | "desktop" | "unknown";

export interface ClientMetadata {
  ip: string | null;
  country: string | null;
  region: string | null;
  city: string | null;
  timezone: string | null;
  deviceType: ClientDeviceType;
  deviceModel: string | null;
  os: string | null;
  browser: string | null;
}

function normalizeIp(raw: string | undefined | null): string | null {
  if (!raw) return null;
  // Handle X-Forwarded-For comma-separated chains by taking the left-most client IP
  const first = raw.split(",")[0]?.trim() ?? "";
  if (!first) return null;
  // Strip IPv4-mapped IPv6 prefix
  return first.replace(/^::ffff:/i, "");
}

function isPrivateOrLocalIp(ip: string): boolean {
  if (
    ip === "127.0.0.1" ||
    ip === "::1" ||
    ip === "0.0.0.0" ||
    ip === "localhost"
  ) {
    return true;
  }
  if (ip.startsWith("10.") || ip.startsWith("192.168.")) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  if (/^(fc|fd|fe80):/i.test(ip)) return true;
  return false;
}

function resolveClientIp(request: FastifyRequest): string | null {
  const cfIp = request.headers["cf-connecting-ip"];
  if (typeof cfIp === "string" && cfIp.trim()) {
    return normalizeIp(cfIp);
  }
  const xff = request.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    return normalizeIp(xff);
  }
  return normalizeIp(request.ip);
}

function cleanHint(header: string | string[] | undefined): string | null {
  if (typeof header !== "string") return null;
  const cleaned = header.trim().replace(/^"|"$/g, "");
  return cleaned || null;
}

/**
 * 100% offline client IP, geolocation, and device metadata extraction.
 * Never calls any external geolocation API; handles local/private IPs and
 * missing/malformed headers gracefully without throwing.
 */
export function extractClientMetadata(request: FastifyRequest): ClientMetadata {
  const ip = resolveClientIp(request);

  let country: string | null = null;
  let region: string | null = null;
  let city: string | null = null;
  let timezone: string | null = null;

  if (ip && !isPrivateOrLocalIp(ip)) {
    try {
      const geo = geoip.lookup(ip);
      if (geo) {
        country = geo.country || null;
        region = geo.region || null;
        city = geo.city || null;
        timezone = geo.timezone || null;
      }
    } catch {
      // Never fail auth on offline GeoIP lookup errors
    }
  }

  let deviceType: ClientDeviceType = "unknown";
  let deviceModel: string | null = null;
  let os: string | null = null;
  let browser: string | null = null;

  try {
    const ua =
      typeof request.headers["user-agent"] === "string"
        ? request.headers["user-agent"]
        : "";
    const chMobile = cleanHint(request.headers["sec-ch-ua-mobile"]);
    const chPlatform = cleanHint(request.headers["sec-ch-ua-platform"]);

    const parser = new UAParser(ua);
    const result = parser.getResult();

    const parsedType = result.device.type?.toLowerCase();
    if (parsedType === "mobile") {
      deviceType = "mobile";
    } else if (parsedType === "tablet") {
      deviceType = "tablet";
    } else if (chMobile === "?1") {
      deviceType = "mobile";
    } else if (
      result.os.name ||
      result.browser.name ||
      chPlatform
    ) {
      deviceType = "desktop";
    }

    const vendor = result.device.vendor?.trim();
    const model = result.device.model?.trim();
    if (model) {
      deviceModel =
        vendor && !model.toLowerCase().startsWith(vendor.toLowerCase())
          ? `${vendor} ${model}`
          : model;
    }

    const osName = result.os.name?.trim() || chPlatform || null;
    const osVersion = result.os.version?.trim();
    if (osName) {
      const majorVer = osVersion?.split(".")[0];
      os = majorVer ? `${osName} ${majorVer}` : osName;
    }

    const browserName = result.browser.name?.trim();
    if (browserName) {
      browser = browserName;
    }
  } catch {
    // Graceful fallback
  }

  return {
    ip,
    country,
    region,
    city,
    timezone,
    deviceType,
    deviceModel,
    os,
    browser,
  };
}

export function buildUserTelemetryUpdate(meta: ClientMetadata) {
  return {
    lastIp: meta.ip,
    lastCountry: meta.country,
    lastRegion: meta.region,
    lastCity: meta.city,
    lastDeviceType: meta.deviceType,
    lastOs: meta.os,
    lastBrowser: meta.browser,
    lastDeviceModel: meta.deviceModel,
    lastSeenAt: new Date(),
  };
}

export const NULLIFIED_TELEMETRY_FIELDS = {
  lastIp: null,
  lastCountry: null,
  lastRegion: null,
  lastCity: null,
  lastDeviceType: null,
  lastOs: null,
  lastBrowser: null,
  lastDeviceModel: null,
  lastSeenAt: null,
} as const;
