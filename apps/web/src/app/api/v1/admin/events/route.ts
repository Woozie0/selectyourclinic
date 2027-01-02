import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const apiOrigin = (
    process.env.API_INTERNAL_URL ||
    process.env.API_INTERNAL_ORIGIN ||
    "http://127.0.0.1:3001"
  ).replace(/\/+$/, "");

  const cookie = request.headers.get("cookie");
  const authHeader = request.headers.get("authorization");
  const reqId = request.headers.get("x-request-id");

  const upstreamRes = await fetch(`${apiOrigin}/api/v1/admin/events`, {
    method: "GET",
    headers: {
      Accept: "text/event-stream",
      ...(cookie ? { Cookie: cookie } : {}),
      ...(authHeader ? { Authorization: authHeader } : {}),
      ...(reqId ? { "X-Request-Id": reqId } : {}),
    },
    cache: "no-store",
    signal: request.signal,
  });

  if (!upstreamRes.ok || !upstreamRes.body) {
    const errText = await upstreamRes.text().catch(() => "SSE stream error");
    return new Response(errText, {
      status: upstreamRes.status,
      headers: {
        "Content-Type":
          upstreamRes.headers.get("content-type") ?? "application/problem+json",
      },
    });
  }

  const upstreamReader = upstreamRes.body.getReader();

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await upstreamReader.read();
        if (done) {
          controller.close();
          return;
        }
        if (value) {
          controller.enqueue(value);
        }
      } catch {
        controller.close();
      }
    },
    async cancel() {
      await upstreamReader.cancel().catch(() => undefined);
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
