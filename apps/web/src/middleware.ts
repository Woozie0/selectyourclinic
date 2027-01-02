import { NextResponse, type NextRequest } from "next/server";

const PRIVATE_NO_STORE_PREFIXES = [
  "/matches",
  "/vault",
  "/camera",
  "/consultant-chat",
  "/settings",
  "/clinic-portal",
  "/guide-portal",
  "/admin",
  "/mfa",
];

function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary);
}

function resolveRequestId(req: NextRequest): string {
  const incoming = req.headers.get("x-request-id");
  if (incoming && /^[a-zA-Z0-9_.-]{8,64}$/.test(incoming)) {
    return incoming;
  }
  return crypto.randomUUID();
}

function buildContentSecurityPolicy(nonce: string): string {
  const isDev = process.env.NODE_ENV === "development";
  const cookieSecure = process.env.COOKIE_SECURE === "true";
  const medicalVaultOrigin = (
    process.env.MEDICAL_VAULT_PUBLIC_ORIGIN ?? ""
  ).trim();
  const s3PublicRaw = (
    process.env.S3_PUBLIC_ENDPOINT ??
    process.env.S3_ENDPOINT ??
    ""
  ).trim();

  const imgSrc = ["'self'", "data:", "blob:"];
  if (medicalVaultOrigin) {
    imgSrc.push(medicalVaultOrigin);
  }
  if (s3PublicRaw) {
    try {
      const origin = new URL(s3PublicRaw).origin;
      if (!imgSrc.includes(origin)) imgSrc.push(origin);
    } catch {
      // Ignore malformed origin
    }
  }
  if (!cookieSecure) {
    for (const devOrigin of ["http://localhost:9000", "http://127.0.0.1:9000"]) {
      if (!imgSrc.includes(devOrigin)) imgSrc.push(devOrigin);
    }
  }

  const scriptSrc = [
    "'self'",
    `'nonce-${nonce}'`,
    "'strict-dynamic'",
    ...(isDev ? ["'unsafe-eval'"] : []),
  ];

  const directives = [
    "default-src 'self'",
    `script-src ${scriptSrc.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src ${imgSrc.join(" ")}`,
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ];

  if (cookieSecure) {
    directives.push("upgrade-insecure-requests");
  }

  return directives.join("; ");
}

function applyBaselineSecurityHeaders(
  response: NextResponse,
  requestId: string,
): void {
  response.headers.set("X-Request-Id", requestId);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Permitted-Cross-Domain-Policies", "none");
  response.headers.set("Origin-Agent-Cluster", "?1");
  response.headers.set(
    "Cross-Origin-Opener-Policy",
    "same-origin-allow-popups",
  );
  response.headers.set("Cross-Origin-Resource-Policy", "same-origin");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set(
    "Permissions-Policy",
    "camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), bluetooth=(), accelerometer=(), gyroscope=()",
  );
  response.headers.set("X-Frame-Options", "SAMEORIGIN");

  if (
    process.env.NODE_ENV === "production" ||
    process.env.COOKIE_SECURE === "true"
  ) {
    response.headers.set(
      "Strict-Transport-Security",
      "max-age=63072000; includeSubDomains; preload",
    );
  }
}

export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // 0. Canonical 308 permanent redirect: www.selectyourclinic.com -> https://selectyourclinic.com
  const hostHeader = (
    request.headers.get("x-forwarded-host") ??
    request.headers.get("host") ??
    ""
  )
    .toLowerCase()
    .split(":")[0];
  if (hostHeader === "www.selectyourclinic.com") {
    const canonical = new URL(
      `${pathname}${search}`,
      "https://selectyourclinic.com",
    );
    return NextResponse.redirect(canonical, 308);
  }

  const requestId = resolveRequestId(request);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-request-id", requestId);

  const apiOrigin = (
    process.env.API_INTERNAL_URL ||
    process.env.API_INTERNAL_ORIGIN ||
    "http://127.0.0.1:3001"
  ).replace(/\/+$/, "");
  const publicMediaOrigin = (process.env.PUBLIC_MEDIA_ORIGIN ?? "")
    .trim()
    .replace(/\/+$/, "");
  const s3Endpoint = (
    process.env.S3_ENDPOINT ?? "http://127.0.0.1:9000"
  ).replace(/\/+$/, "");
  const s3PublicBucket = process.env.S3_PUBLIC_BUCKET ?? "syc-public-media";

  // 1. Runtime SSE pass-through to Route Handler (preserves unbuffered ReadableStream)
  if (pathname === "/api/v1/events/stream") {
    const res = NextResponse.next({
      request: { headers: requestHeaders },
    });
    applyBaselineSecurityHeaders(res, requestId);
    res.headers.set("Cache-Control", "no-store, no-cache, no-transform");
    return res;
  }

  // 2. Runtime proxy rewrites for API & Health (works cleanly across Docker standalone / env switches)
  if (
    pathname.startsWith("/api/v1/") ||
    pathname === "/health" ||
    pathname.startsWith("/health/")
  ) {
    const forwardedProto =
      request.headers.get("x-forwarded-proto") ??
      request.nextUrl.protocol.replace(":", "");
    const forwardedHost =
      request.headers.get("x-forwarded-host") ??
      request.headers.get("host") ??
      request.nextUrl.host;
    if (forwardedHost) {
      requestHeaders.set(
        "x-syc-public-origin",
        `${forwardedProto}://${forwardedHost}`,
      );
    }
    const res = NextResponse.rewrite(
      new URL(`${pathname}${search}`, apiOrigin),
      { request: { headers: requestHeaders } },
    );
    applyBaselineSecurityHeaders(res, requestId);
    return res;
  }

  // 3. Runtime same-origin public clinic/brand media (static bundled or proxied to MinIO / S3 / R2)
  if (pathname.startsWith("/public-media/")) {
    if (publicMediaOrigin === "static") {
      const res = NextResponse.next({
        request: { headers: requestHeaders },
      });
      applyBaselineSecurityHeaders(res, requestId);
      res.headers.set("Cache-Control", "public, max-age=31536000, immutable");
      return res;
    }
    const objectSubpath = pathname.slice("/public-media".length);
    const targetUrl = publicMediaOrigin
      ? `${publicMediaOrigin}${objectSubpath}${search}`
      : `${s3Endpoint}/${s3PublicBucket}${objectSubpath}${search}`;
    const res = NextResponse.rewrite(new URL(targetUrl), {
      request: { headers: requestHeaders },
    });
    applyBaselineSecurityHeaders(res, requestId);
    return res;
  }

  // 4. Document HTML pages: strict per-request cryptographic nonce CSP
  const nonce = generateCspNonce();
  const csp = buildContentSecurityPolicy(nonce);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });

  response.headers.set("Content-Security-Policy", csp);
  applyBaselineSecurityHeaders(response, requestId);

  if (
    PRIVATE_NO_STORE_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    )
  ) {
    response.headers.set(
      "Cache-Control",
      "no-store, no-cache, must-revalidate, private",
    );
    response.headers.set("Pragma", "no-cache");
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|favicon\\.svg|apple-touch-icon-180\\.png|icon-192\\.png|icon-512\\.png|icon-maskable-512\\.png|manifest\\.webmanifest|sw\\.js|robots\\.txt|sitemap\\.xml|opengraph-image|\\.well-known/|brand/).*)",
  ],
};
