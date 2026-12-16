import { gte, inArray, sql } from "drizzle-orm";
import type { AppDatabase } from "../../db/client.js";
import {
  clinicAccreditations,
  clinicKnowledgeEntries,
  clinics,
  clinicTreatments,
  treatments,
} from "../../db/schema.js";
import { resolvePublicMediaUrl } from "../../storage/public-media-url.js";
import {
  computeMatchScore,
  type ActiveBoostInfo,
  type ClinicCatalogCandidate,
} from "../matching/matching.service.js";
import type {
  ConciergeClinicCard,
  ConciergeCriterionPill,
  ExtractedCriteria,
} from "./concierge.schemas.js";

const INTENT_TO_SLUG: Record<string, string | null> = {
  IMPLANTS: "dental-implants",
  VENEERS_CROWNS: "veneers-crowns",
  FULL_SMILE: "full-new-smile",
  NOT_SURE_YET: null,
  OTHER: null,
};

/**
 * Extracts explicit capitalized proper-noun clinic lookup attempt like "Tell me about Atlas Dental"
 * or "Connaissez-vous Fakename Clinic" so unknown clinic requests never hallucinate.
 */
export function detectNamedClinicQuery(message: string): string | null {
  const m = message.match(
    /(?:about|chez|clinique|clinic)\s+([A-ZÀ-Ý][A-Za-zÀ-ÿ0-9]{2,}(?:\s+[A-ZÀ-Ý][A-Za-zÀ-ÿ0-9]{2,}){0,2})/,
  );
  if (!m?.[1]) return null;
  const candidate = m[1].trim();
  // Ignore common non-name capitalized phrases
  if (
    /^(?:SelectYourClinic|Dental|Istanbul|Turkey|Turquie|Implants|Veneers|Guide|Patient)$/i.test(
      candidate,
    )
  ) {
    return null;
  }
  return candidate;
}

export function buildCriteriaPills(
  criteria: ExtractedCriteria,
  locale: "en" | "fr",
): ConciergeCriterionPill[] {
  const pills: ConciergeCriterionPill[] = [];

  if (criteria.treatmentIntent && criteria.treatmentIntent !== "OTHER") {
    const labelsEn: Record<string, string> = {
      IMPLANTS: "Dental implants",
      VENEERS_CROWNS: "Veneers or crowns",
      FULL_SMILE: "Full smile restoration",
      NOT_SURE_YET: "Not sure yet · Guided advice",
    };
    const labelsFr: Record<string, string> = {
      IMPLANTS: "Implants dentaires",
      VENEERS_CROWNS: "Facettes ou couronnes",
      FULL_SMILE: "Sourire complet",
      NOT_SURE_YET: "Indécis · Avis guidé",
    };
    pills.push({
      key: "treatmentIntent",
      label:
        (locale === "fr"
          ? labelsFr[criteria.treatmentIntent]
          : labelsEn[criteria.treatmentIntent]) ?? criteria.treatmentIntent,
      value: criteria.treatmentIntent,
    });
  }

  if (criteria.budgetMaxEur !== null) {
    pills.push({
      key: "budgetMaxEur",
      label:
        locale === "fr"
          ? `Budget ≤ ${criteria.budgetMaxEur.toLocaleString("fr-FR")} €`
          : `Budget ≤ €${criteria.budgetMaxEur.toLocaleString("en-US")}`,
      value: String(criteria.budgetMaxEur),
    });
  }

  if (criteria.maxStayDays !== null) {
    pills.push({
      key: "maxStayDays",
      label:
        locale === "fr"
          ? `Séjour ≤ ${criteria.maxStayDays} j`
          : `Stay ≤ ${criteria.maxStayDays} days`,
      value: String(criteria.maxStayDays),
    });
  }

  if (criteria.preferredLanguage) {
    const langNames: Record<string, string> = {
      fr: locale === "fr" ? "Français" : "French speaking",
      en: locale === "fr" ? "Anglais" : "English speaking",
      de: locale === "fr" ? "Allemand" : "German speaking",
      ar: locale === "fr" ? "Arabe" : "Arabic speaking",
      tr: locale === "fr" ? "Turc" : "Turkish speaking",
      es: locale === "fr" ? "Espagnol" : "Spanish speaking",
      nl: locale === "fr" ? "Néerlandais" : "Dutch speaking",
    };
    pills.push({
      key: "preferredLanguage",
      label:
        langNames[criteria.preferredLanguage] ??
        criteria.preferredLanguage.toUpperCase(),
      value: criteria.preferredLanguage,
    });
  }

  if (criteria.anxietySensitive) {
    pills.push({
      key: "anxietySensitive",
      label:
        locale === "fr"
          ? "Approche douce / sédation"
          : "Anxiety-gentle / sedation",
      value: "true",
    });
  }

  if (criteria.priorities.includes("REMOTE_AFTERCARE")) {
    pills.push({
      key: "remoteAftercare",
      label: locale === "fr" ? "Suivi à distance" : "Remote aftercare",
      value: "true",
    });
  }

  return pills;
}

/**
 * Grounded hybrid PostgreSQL search combining:
 * 1) Strict VERIFIED clinic catalog + treatment pricing/duration filters
 * 2) pg_trgm similarity & tsvector ranking over clinic_knowledge_entries (ZERO Text-to-SQL)
 * 3) Deterministic suitability_score with hard anti-pay-to-win boost gate (score >= 60, delta <= 10)
 */
export async function searchGroundedClinics(
  db: AppDatabase,
  params: {
    criteria: ExtractedCriteria;
    rawMessage: string;
    locale: "en" | "fr";
    limit?: number;
    unlockedClinicIds?: ReadonlySet<string>;
  },
): Promise<{
  clinics: ConciergeClinicCard[];
  unknownClinicQuery: string | null;
}> {
  const verifiedClinics = await db.select().from(clinics);
  if (verifiedClinics.length === 0) {
    return { clinics: [], unknownClinicQuery: null };
  }

  const clinicIds = verifiedClinics.map((c) => c.id);

  // Sequential awaits over db transaction prevent pg@8 concurrent-query warning on PoolClient
  const cleanOfferings = await db
    .select({
      clinicId: clinicTreatments.clinicId,
      treatmentId: treatments.id,
      treatmentSlug: treatments.slug,
      treatmentName: treatments.nameEn,
      priceMinEur: clinicTreatments.priceMinEur,
      priceMaxEur: clinicTreatments.priceMaxEur,
      stayDaysMin: clinicTreatments.stayDaysMin,
      stayDaysMax: clinicTreatments.stayDaysMax,
      visitsCount: clinicTreatments.visitsCount,
      remoteAftercareIncluded: clinicTreatments.remoteAftercareIncluded,
      priceConfirmedByClinicDisclaimer:
        clinicTreatments.priceConfirmedByClinicDisclaimer,
    })
    .from(clinicTreatments)
    .innerJoin(treatments, sql`${clinicTreatments.treatmentId} = ${treatments.id}`)
    .where(inArray(clinicTreatments.clinicId, clinicIds));

  const now = new Date();
  const accrRows = await db
    .select({
      clinicId: clinicAccreditations.clinicId,
      authority: clinicAccreditations.authority,
    })
    .from(clinicAccreditations)
    .where(gte(clinicAccreditations.validUntil, now));

  const knowledgeRows = await db
    .select({
      clinicId: clinicKnowledgeEntries.clinicId,
      title: clinicKnowledgeEntries.title,
      anxietyFriendly: clinicKnowledgeEntries.anxietyFriendly,
      sedationAvailable: clinicKnowledgeEntries.sedationAvailable,
      inHouseLab: clinicKnowledgeEntries.inHouseLab,
      vipTransfer: clinicKnowledgeEntries.vipTransfer,
      tags: clinicKnowledgeEntries.tags,
    })
    .from(clinicKnowledgeEntries)
    .where(inArray(clinicKnowledgeEntries.clinicId, clinicIds));

  // Hybrid PostgreSQL full-text + pg_trgm trigram relevance query (parameterized)
  const trgmScores = new Map<string, number>();
  const queryTerm = [
    params.criteria.treatmentQuery ?? "",
    params.rawMessage,
  ]
    .join(" ")
    .toLowerCase()
    .slice(0, 120)
    .trim();

  if (queryTerm.length >= 3) {
    const hybridRes = await db.execute(sql`
      SELECT
        c.id AS clinic_id,
        GREATEST(
          COALESCE(MAX(similarity(k.search_text, ${queryTerm})), 0),
          COALESCE(similarity(lower(c.name || ' ' || c.district || ' ' || c.city), ${queryTerm}), 0),
          COALESCE(MAX(ts_rank(k.search_document, plainto_tsquery('simple', ${queryTerm}))), 0)
        ) AS relevance
      FROM clinics c
      LEFT JOIN clinic_knowledge_entries k ON k.clinic_id = c.id
      GROUP BY c.id
    `);
    for (const row of hybridRes.rows as Array<{
      clinic_id: string;
      relevance: number;
    }>) {
      trgmScores.set(row.clinic_id, Number(row.relevance) || 0);
    }
  }

  // Active B2B visibility boosts (respecting strict >=60 suitability gate)
  const boostsRes = await db.execute(
    sql`SELECT boost_id, clinic_id, target_treatment_id FROM syc_active_boosts_for_matching()`,
  );
  const boostsByClinic = new Map<string, ActiveBoostInfo>();
  for (const row of boostsRes.rows as Array<{
    boost_id: string;
    clinic_id: string;
    target_treatment_id: string | null;
  }>) {
    boostsByClinic.set(row.clinic_id, {
      boostId: row.boost_id,
      clinicId: row.clinic_id,
      targetTreatmentId: row.target_treatment_id,
    });
  }

  // Check if user named a specific nonexistent clinic (anti-hallucination check)
  const namedClinic = detectNamedClinicQuery(params.rawMessage);
  let unknownClinicQuery: string | null = null;
  if (namedClinic) {
    const namedLower = namedClinic.toLowerCase();
    const matchedName = verifiedClinics.some((c) => {
      const n = c.name.toLowerCase();
      return n.includes(namedLower) || namedLower.includes(n);
    });
    const maxNameSim = Math.max(
      0,
      ...verifiedClinics.map((c) => trgmScores.get(c.id) ?? 0),
    );
    if (!matchedName && maxNameSim < 0.35) {
      unknownClinicQuery = namedClinic;
    }
  }

  const targetSlug = params.criteria.treatmentIntent
    ? (INTENT_TO_SLUG[params.criteria.treatmentIntent] ?? null)
    : null;

  const ranked: Array<{
    card: ConciergeClinicCard;
    rankingScore: number;
  }> = [];

  for (const c of verifiedClinics) {
    if (c.verificationStatus !== "VERIFIED") continue;
    const clinicOfferings = cleanOfferings.filter((o) => o.clinicId === c.id);
    if (clinicOfferings.length === 0) continue;

    // Exclude legacy synthetic test rows with no logos when real partner clinics exist
    const hasLogo = Boolean(c.logoObjectKey);

    const clinicAccrs = accrRows
      .filter((a) => a.clinicId === c.id)
      .map((a) => a.authority);
    const clinicKnowledge = knowledgeRows.filter((k) => k.clinicId === c.id);

    const candidate: ClinicCatalogCandidate = {
      clinicId: c.id,
      slug: c.slug,
      name: c.name,
      city: c.city,
      district: c.district,
      verificationStatus: c.verificationStatus,
      languagesSpoken: c.languagesSpoken,
      aftercarePolicy: c.aftercarePolicy,
      activeAccreditationsCount: clinicAccrs.length,
      offerings: clinicOfferings,
    };

    const effectiveLocale =
      params.criteria.preferredLanguage ?? params.locale ?? "en";

    const computed = computeMatchScore(
      candidate,
      {
        step1TreatmentIntent:
          params.criteria.treatmentIntent ?? "NOT_SURE_YET",
        step2Priorities: params.criteria.priorities,
        step3BudgetEurMax: params.criteria.budgetMaxEur,
        preferredLocale: effectiveLocale,
      },
      boostsByClinic.get(c.id) ?? null,
    );

    if (!computed) continue;

    const primaryOffering =
      (targetSlug
        ? clinicOfferings.find((o) => o.treatmentSlug === targetSlug)
        : undefined) ?? clinicOfferings[0]!;

    // Compute grounded bonus/penalty adjustments for nuanced concierge attributes
    let docDelta = 0;
    const extraReasons = [...computed.fitReasons];

    if (params.criteria.maxStayDays !== null) {
      if (primaryOffering.stayDaysMax <= params.criteria.maxStayDays) {
        docDelta += 8;
        extraReasons.push({
          code: "STAY_DURATION_FIT",
          label:
            params.locale === "fr"
              ? `Séjour court ${primaryOffering.stayDaysMin}–${primaryOffering.stayDaysMax} jours`
              : `Fits stay window (${primaryOffering.stayDaysMin}–${primaryOffering.stayDaysMax} days)`,
        });
      } else {
        docDelta -= 14;
      }
    }

    if (params.criteria.anxietySensitive) {
      const supportsAnxiety = clinicKnowledge.some(
        (k) => k.anxietyFriendly || k.sedationAvailable,
      );
      if (supportsAnxiety) {
        docDelta += 10;
        extraReasons.push({
          code: "ANXIETY_PATHWAY",
          label:
            params.locale === "fr"
              ? "Protocole apaisé pour patients anxieux / sédation"
              : "Gentle anxiety support & sedation available",
        });
      } else {
        docDelta -= 6;
      }
    }

    const trgm = trgmScores.get(c.id) ?? 0;
    if (trgm >= 0.12) {
      docDelta += Math.min(8, Math.round(trgm * 16));
    }

    // Strict filter when budget ceiling is tight (penalize heavily if priceMin exceeds ceiling * 1.1)
    if (
      params.criteria.budgetMaxEur !== null &&
      primaryOffering.priceMinEur > params.criteria.budgetMaxEur
    ) {
      docDelta -= 22;
    }

    // Strict language fit signal
    if (
      params.criteria.preferredLanguage &&
      !c.languagesSpoken.includes(params.criteria.preferredLanguage)
    ) {
      docDelta -= 12;
    }

    // Penalize legacy test fixtures without official logos below real seeded partner clinics
    if (!hasLogo) {
      docDelta -= 30;
    }

    const finalSuitability = Math.max(
      0,
      Math.min(100, computed.suitabilityScore + docDelta),
    );
    const rankingScore = finalSuitability + computed.boostDelta;

    const dedupReasons = Array.from(
      new Map(extraReasons.map((r) => [r.code, r])).values(),
    ).slice(0, 4);

    const pricingLocked = !(params.unlockedClinicIds?.has(c.id) ?? false);

    ranked.push({
      rankingScore,
      card: {
        clinicId: c.id,
        matchId: null,
        matchState: null,
        clinicSlug: c.slug,
        clinicName: c.name,
        city: c.city,
        district: c.district,
        logoUrl: resolvePublicMediaUrl(c.logoObjectKey),
        logoSurfaceTone: c.logoSurfaceTone,
        suitabilityScore: finalSuitability,
        visibilityBoostApplied: computed.visibilityBoostApplied,
        isFeaturedPartner: computed.isFeaturedPartner,
        languagesSpoken: c.languagesSpoken,
        aftercarePolicy: c.aftercarePolicy,
        accreditations: clinicAccrs,
        highlights: clinicKnowledge.map((k) => k.title).slice(0, 2),
        fitReasons: dedupReasons,
        pricingLocked,
        indicativeRange: pricingLocked
          ? {
              treatmentName: primaryOffering.treatmentName,
              pricingLocked: true,
              stayDaysMin: primaryOffering.stayDaysMin,
              stayDaysMax: primaryOffering.stayDaysMax,
              visitsCount: primaryOffering.visitsCount,
              remoteAftercareIncluded: primaryOffering.remoteAftercareIncluded,
              priceConfirmedByClinicDisclaimer:
                primaryOffering.priceConfirmedByClinicDisclaimer,
            }
          : {
              treatmentName: primaryOffering.treatmentName,
              pricingLocked: false,
              priceMinEur: primaryOffering.priceMinEur,
              priceMaxEur: primaryOffering.priceMaxEur,
              stayDaysMin: primaryOffering.stayDaysMin,
              stayDaysMax: primaryOffering.stayDaysMax,
              visitsCount: primaryOffering.visitsCount,
              remoteAftercareIncluded: primaryOffering.remoteAftercareIncluded,
              priceConfirmedByClinicDisclaimer:
                primaryOffering.priceConfirmedByClinicDisclaimer,
            },
      },
    });
  }

  ranked.sort((a, b) => {
    if (b.rankingScore !== a.rankingScore) {
      return b.rankingScore - a.rankingScore;
    }
    return b.card.suitabilityScore - a.card.suitabilityScore;
  });

  // If user strictly excluded everything above score 35, return empty instead of bad fits
  const limit = params.limit ?? 3;
  const topClinics = ranked
    .filter((r) => r.card.suitabilityScore >= 40)
    .slice(0, limit)
    .map((r) => r.card);

  return {
    clinics: topClinics,
    unknownClinicQuery,
  };
}
