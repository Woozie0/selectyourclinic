import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const ticket = request.nextUrl.searchParams.get("ticket");
  if (!ticket) {
    return new Response(
      JSON.stringify({
        title: "Unauthorized",
        status: 401,
        detail: "Missing SSE ticket",
        code: "MISSING_SSE_TICKET",
      }),
      {
        status: 401,
        headers: { "Content-Type": "application/problem+json" },
      },
    );
  }

  const apiOrigin = (
    process.env.API_INTERNAL_URL ||
    process.env.API_INTERNAL_ORIGIN ||
    "http://127.0.0.1:3001"
  ).replace(/\/+$/, "");
  const upstreamUrl = `${apiOrigin}/api/v1/events/stream?ticket=${encodeURIComponent(ticket)}`;
  const reqId = request.headers.get("x-request-id");

  const upstreamRes = await fetch(upstreamUrl, {
    method: "GET",
    headers: {
      Accept: "text/event-stream",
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
