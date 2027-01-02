import { eq } from "drizzle-orm";
import type { AppEnv } from "../config/env.js";
import { withDbContext } from "./client.js";
import { users } from "./schema.js";
import { computeBlindIndex } from "../security/crypto/index.js";
import { writeAuditLog } from "../modules/audit/audit.service.js";

/**
 * Idempotent founder bootstrap:
 * Reads `env.SUPER_ADMIN_EMAIL` (never hardcoded in git) and upgrades that
 * existing account to `SUPER_ADMIN` inside a `SUPER_ADMIN` DB context.
 * Safe across repeated startups: if the account is already `SUPER_ADMIN` or
 * another `SUPER_ADMIN` already exists, it exits cleanly without error.
 */
export async function ensureSuperAdminBootstrapped(
  env: AppEnv,
): Promise<{ status: "skipped" | "already_super_admin" | "promoted" | "not_found"; userId?: string }> {
  const email = env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  if (!email) {
    return { status: "skipped" };
  }

  const blindIdx = computeBlindIndex(email, env.SYC_BLIND_INDEX_PEPPER_HEX);

  return withDbContext(
    { userId: "00000000-0000-4000-8000-000000000000", role: "SUPER_ADMIN" },
    async (tx) => {
      // If a SUPER_ADMIN already exists, respect the single-founder lock
      const [existingSuper] = await tx
        .select({ id: users.id, emailNormalized: users.emailNormalized })
        .from(users)
        .where(eq(users.role, "SUPER_ADMIN"))
        .limit(1);

      if (existingSuper) {
        return { status: "already_super_admin", userId: existingSuper.id };
      }

      // Find founder's existing account by blind index or normalized email
      const [byBlind] = await tx
        .select({
          id: users.id,
          role: users.role,
          emailNormalized: users.emailNormalized,
          emailBlindIdx: users.emailBlindIdx,
        })
        .from(users)
        .where(eq(users.emailBlindIdx, blindIdx))
        .limit(1);

      const target =
        byBlind ??
        (
          await tx
            .select({
              id: users.id,
              role: users.role,
              emailNormalized: users.emailNormalized,
              emailBlindIdx: users.emailBlindIdx,
            })
            .from(users)
            .where(eq(users.emailNormalized, email))
            .limit(1)
        )[0];

      if (!target) {
        return { status: "not_found" };
      }

      await tx
        .update(users)
        .set({
          role: "SUPER_ADMIN",
          emailNormalized: email,
          ...(target.emailBlindIdx ? {} : { emailBlindIdx: blindIdx }),
          isActive: true,
          updatedAt: new Date(),
        })
        .where(eq(users.id, target.id));

      await writeAuditLog(tx, {
        actorUserId: target.id,
        actorRole: "SUPER_ADMIN",
        action: "SUPER_ADMIN_BOOTSTRAPPED",
        resourceType: "user",
        resourceId: target.id,
        metadata: { previousRole: target.role },
      });

      return { status: "promoted", userId: target.id };
    },
  );
}
