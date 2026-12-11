import { desc, eq, sql } from "drizzle-orm";
import type { CreditReason } from "@syc/shared-types";
import type { AppDatabase } from "../db/client.js";
import { creditLedger } from "../db/schema.js";

export class InsufficientCreditsError extends Error {
  constructor(clinicId: string, currentBalance: number, attemptedDebit: number) {
    super(
      `Insufficient credits for clinic ${clinicId}: balance=${currentBalance}, requested=${attemptedDebit}`,
    );
    this.name = "InsufficientCreditsError";
  }
}

/**
 * Performs a concurrency-safe append-only ledger mutation for a clinic.
 * Acquires a row-level lock on the clinic row (`SELECT ... FOR UPDATE`)
 * inside the active transaction to serialize parallel credit debits.
 */
export async function appendCreditLedgerEntry(
  tx: AppDatabase,
  params: {
    clinicId: string;
    delta: number;
    reason: CreditReason;
    idempotencyKey: string;
    referenceId?: string | null;
  },
) {
  if (params.delta === 0) {
    throw new Error("Credit ledger delta cannot be zero");
  }

  // Idempotency short-circuit inside transaction
  const existing = await tx
    .select()
    .from(creditLedger)
    .where(eq(creditLedger.idempotencyKey, params.idempotencyKey))
    .limit(1);

  if (existing[0]) {
    return existing[0];
  }

  // Lock the parent clinic row so concurrent debits execute strictly serially
  await tx.execute(
    sql`SELECT id FROM clinics WHERE id = ${params.clinicId} FOR UPDATE`,
  );

  const latest = await tx
    .select({ balanceAfter: creditLedger.balanceAfter })
    .from(creditLedger)
    .where(eq(creditLedger.clinicId, params.clinicId))
    .orderBy(desc(creditLedger.createdAt), desc(creditLedger.id))
    .limit(1);

  const currentBalance = latest[0]?.balanceAfter ?? 0;
  const nextBalance = currentBalance + params.delta;

  if (nextBalance < 0) {
    throw new InsufficientCreditsError(
      params.clinicId,
      currentBalance,
      Math.abs(params.delta),
    );
  }

  const [inserted] = await tx
    .insert(creditLedger)
    .values({
      clinicId: params.clinicId,
      delta: params.delta,
      balanceAfter: nextBalance,
      reason: params.reason,
      idempotencyKey: params.idempotencyKey,
      referenceId: params.referenceId ?? null,
    })
    .returning();

  return inserted;
}
