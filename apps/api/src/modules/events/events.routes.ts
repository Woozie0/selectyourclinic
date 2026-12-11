import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { getValkey } from "../../infra/valkey.js";
import { UnauthorizedError } from "../../security/errors.js";
import type { createAuthGuards } from "../../security/http-guards.js";
import {
  clinicChannel,
  consumeSseTicket,
  issueSseTicket,
  userChannel,
} from "./events.service.js";

export function createEventsRoutes(
  guards: ReturnType<typeof createAuthGuards>,
  options?: { onStreamCountChange?: (delta: number) => void },
): FastifyPluginAsyncZod {
  return async (app) => {
    const activeStreams = new Set<() => Promise<void>>();

    app.addHook("onClose", async () => {
      await Promise.all(Array.from(activeStreams).map((closeFn) => closeFn()));
    });

    // POST /api/v1/events/ticket (Bearer auth -> single-use 30s opaque ticket)
    app.post(
      "/ticket",
      {
        preHandler: [guards.requireAuth, guards.requireMfaForPrivilegedRoles],
        schema: {
          tags: ["Events (SSE)"],
          summary:
            "Issue a single-use 30s opaque SSE ticket (never put JWT in URL)",
          response: {
            201: z.object({
              ticket: z.string(),
              expiresInSeconds: z.number().int(),
            }),
          },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        const result = await issueSseTicket({
          userId: actor.userId,
          role: actor.role,
          clinicId: actor.clinicId,
        });
        return reply.code(201).send(result);
      },
    );

    // GET /api/v1/events/stream?ticket=<opaque>
    app.get(
      "/stream",
      {
        schema: {
          tags: ["Events (SSE)"],
          summary: "Open authenticated SSE stream using a single-use Valkey ticket",
          querystring: z.object({
            ticket: z.string().min(16).max(256),
          }),
        },
      },
      async (request, reply) => {
        const identity = await consumeSseTicket(request.query.ticket);
        if (!identity) {
          throw new UnauthorizedError(
            "Invalid, expired, or already used SSE ticket",
            "INVALID_SSE_TICKET",
          );
        }

        reply.hijack();
        const raw = reply.raw;
        raw.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });
        raw.write(`event: ready\ndata: ${JSON.stringify({ ok: true })}\n\n`);

        const subscriber = getValkey().duplicate();
        const channels = [userChannel(identity.userId)];
        if (identity.clinicId) {
          channels.push(clinicChannel(identity.clinicId));
        }

        const onMessage = (_channel: string, message: string) => {
          if (!raw.writableEnded) {
            try {
              const parsed = JSON.parse(message) as { type?: string };
              const eventName = parsed.type ?? "message";
              raw.write(`event: ${eventName}\ndata: ${message}\n\n`);
            } catch {
              raw.write(`data: ${message}\n\n`);
            }
          }
        };

        subscriber.on("message", onMessage);
        await subscriber.subscribe(...channels);

        const heartbeat = setInterval(() => {
          if (!raw.writableEnded) {
            raw.write(": heartbeat\n\n");
          }
        }, 25000);

        let closed = false;
        const cleanup = async () => {
          if (closed) return;
          closed = true;
          activeStreams.delete(cleanup);
          options?.onStreamCountChange?.(-1);
          clearInterval(heartbeat);
          subscriber.off("message", onMessage);
          await subscriber.unsubscribe(...channels).catch(() => undefined);
          await subscriber.quit().catch(() => undefined);
          if (!raw.writableEnded) {
            raw.end();
          }
        };

        activeStreams.add(cleanup);
        options?.onStreamCountChange?.(1);
        request.raw.on("close", () => {
          void cleanup();
        });
      },
    );
  };
}
