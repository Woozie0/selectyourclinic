import { runBootstrapProdDb } from "../apps/api/src/db/bootstrap-prod-db.js";

runBootstrapProdDb().catch((err) => {
  console.error("[bootstrap-prod-db] Failed:", err);
  process.exit(1);
});
