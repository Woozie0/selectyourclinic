import { getEnv } from "./config/env.js";
import { assertUnprivilegedDbConnection, closeAppPool } from "./db/client.js";
import { closeValkey } from "./infra/valkey.js";
import { buildApp } from "./app.js";

async function main() {
  const env = getEnv();

  if (env.NODE_ENV === "production") {
    await assertUnprivilegedDbConnection();
  }

  const app = await buildApp({ env });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, "Shutting down API server gracefully");

    const forceTimer = setTimeout(() => {
      app.log.error("Forced exit after 10s graceful shutdown timeout");
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    try {
      await app.close();
      await closeValkey();
      await closeAppPool();
      clearTimeout(forceTimer);
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, "Error during graceful shutdown");
      process.exit(1);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({ host: env.HOST, port: env.PORT });
}

main().catch((err) => {
  console.error("Fatal error starting server:", err);
  process.exit(1);
});
