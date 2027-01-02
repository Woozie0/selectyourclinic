import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getRawAppDb } from "../../db/client.js";
import { pingValkey } from "../../infra/valkey.js";

export const healthRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/health",
    {
      schema: {
        tags: ["Health"],
        summary: "Lightweight unauthenticated health probe",
        response: {
          200: z.object({ status: z.literal("ok") }),
        },
      },
    },
    async () => ({ status: "ok" as const }),
  );

  app.get(
    "/health/live",
    {
      schema: {
        tags: ["Health"],
        summary: "Liveness probe",
        response: {
          200: z.object({ status: z.literal("ok") }),
        },
      },
    },
    async () => ({ status: "ok" as const }),
  );

  app.get(
    "/health/ready",
    {
      schema: {
        tags: ["Health"],
        summary: "Readiness probe (PostgreSQL + Valkey)",
        response: {
          200: z.object({
            status: z.literal("ready"),
            postgres: z.literal("up"),
            valkey: z.literal("up"),
          }),
          503: z.object({
            status: z.literal("degraded"),
            postgres: z.enum(["up", "down"]),
            valkey: z.enum(["up", "down"]),
          }),
        },
      },
    },
    async (_request, reply) => {
      let pgUp = false;
      let valkeyUp = false;

      try {
        await getRawAppDb().execute(sql`SELECT 1`);
        pgUp = true;
      } catch {
        pgUp = false;
      }

      try {
        valkeyUp = await pingValkey();
      } catch {
        valkeyUp = false;
      }

      if (pgUp && valkeyUp) {
        return reply.code(200).send({
          status: "ready" as const,
          postgres: "up" as const,
          valkey: "up" as const,
        });
      }

      return reply.code(503).send({
        status: "degraded" as const,
        postgres: pgUp ? ("up" as const) : ("down" as const),
        valkey: valkeyUp ? ("up" as const) : ("down" as const),
      });
    },
  );
};
