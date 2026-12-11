export interface FitReason {
  code: string;
  label: string;
}

export interface ClinicCatalogCandidate {
  clinicId: string;
  slug: string;
  name: string;
  city: string;
  district: string;
  verificationStatus: "PENDING" | "VERIFIED" | "SUSPENDED";
  languagesSpoken: string[];
  aftercarePolicy: string;
  activeAccreditationsCount: number;
  offerings: Array<{
    treatmentId: string;
    treatmentSlug: string;
    treatmentName: string;
    priceMinEur: number;
    priceMaxEur: number;
    stayDaysMin: number;
    stayDaysMax: number;
    visitsCount: number;
    remoteAftercareIncluded: boolean;
  }>;
}

export interface QualificationForMatching {
  step1TreatmentIntent:
    | "IMPLANTS"
    | "VENEERS_CROWNS"
    | "FULL_SMILE"
    | "NOT_SURE_YET"
    | "OTHER";
  step2Priorities: string[];
  step3BudgetEurMax: number | null;
  preferredLocale: string;
}

export interface ActiveBoostInfo {
  boostId: string;
  clinicId: string;
  targetTreatmentId: string | null;
}

export interface ComputedMatchResult {
  clinicId: string;
  suitabilityScore: number;
  boostDelta: number;
  rankingScore: number;
  visibilityBoostApplied: boolean;
  isFeaturedPartner: boolean;
  boostId: string | null;
  fitReasons: FitReason[];
}

const INTENT_TO_TREATMENT_SLUG: Record<string, string | null> = {
  IMPLANTS: "dental-implants",
  VENEERS_CROWNS: "veneers-crowns",
  FULL_SMILE: "full-new-smile",
  NOT_SURE_YET: null,
  OTHER: null,
};

export const MIN_SCORE_FOR_BOOST = 60;
export const MAX_BOOST_DELTA = 10;
const APPLIED_BOOST_DELTA = 8;

/**
 * Pure, deterministic, auditable clinical matching algorithm.
 * Enforces strict separation between clinical suitability (0–100)
 * and B2B visibility boosts (max +10, strictly gated on suitabilityScore >= 60).
 */
export function computeMatchScore(
  clinic: ClinicCatalogCandidate,
  qual: QualificationForMatching,
  activeBoost: ActiveBoostInfo | null,
): ComputedMatchResult | null {
  if (clinic.verificationStatus !== "VERIFIED") {
    return null;
  }

  let score = 0;
  const reasons: FitReason[] = [];

  const targetSlug = INTENT_TO_TREATMENT_SLUG[qual.step1TreatmentIntent] ?? null;
  let primaryOffering = clinic.offerings[0] ?? null;

  // 1. Treatment fit (max 40 pts)
  if (targetSlug) {
    const exact = clinic.offerings.find((o) => o.treatmentSlug === targetSlug);
    if (exact) {
      score += 40;
      primaryOffering = exact;
      reasons.push({
        code: "TREATMENT_EXACT_MATCH",
        label: `Provides ${exact.treatmentName} with transparent pricing`,
      });
    } else {
      // Unsuitable for specific treatment -> capped so total score < 60
      score += 0;
    }
  } else {
    // NOT_SURE_YET or OTHER: reward clinics with broader diagnostic offerings
    const breadthScore = clinic.offerings.length >= 2 ? 38 : 28;
    score += clinic.offerings.length > 0 ? breadthScore : 0;
    reasons.push({
      code: "DIAGNOSTIC_TRIAGE_READY",
      label: "Offers diagnostic assessment before confirming treatment",
    });
  }

  // 2. Budget fit (max 20 pts)
  if (primaryOffering) {
    if (qual.step3BudgetEurMax === null) {
      score += 15;
    } else if (primaryOffering.priceMaxEur <= qual.step3BudgetEurMax) {
      score += 20;
      reasons.push({
        code: "BUDGET_FULL_FIT",
        label: `Indicative €${primaryOffering.priceMinEur.toLocaleString("en-US")}–€${primaryOffering.priceMaxEur.toLocaleString("en-US")} fits your budget`,
      });
    } else if (primaryOffering.priceMinEur <= qual.step3BudgetEurMax) {
      score += 14;
      reasons.push({
        code: "BUDGET_START_FIT",
        label: `Starts at €${primaryOffering.priceMinEur.toLocaleString("en-US")} within your target budget`,
      });
    } else if (primaryOffering.priceMinEur <= qual.step3BudgetEurMax * 1.15) {
      score += 6;
    }
  }

  // 3. Language fit (max 15 pts)
  if (clinic.languagesSpoken.includes(qual.preferredLocale)) {
    score += 15;
    reasons.push({
      code: "LANGUAGE_NATIVE_MATCH",
      label: `Care team speaks your preferred language (${qual.preferredLocale.toUpperCase()})`,
    });
  } else if (clinic.languagesSpoken.includes("en")) {
    score += 8;
    reasons.push({
      code: "LANGUAGE_ENGLISH_SUPPORT",
      label: "English-speaking international coordinator",
    });
  }

  // 4. Aftercare & Logistics (max 15 pts)
  if (primaryOffering) {
    if (primaryOffering.remoteAftercareIncluded) {
      score += 12;
      reasons.push({
        code: "REMOTE_AFTERCARE",
        label: "Includes remote post-treatment check-ups at home",
      });
    } else {
      score += 4;
    }
    if (primaryOffering.stayDaysMax <= 7) {
      score += 3;
      reasons.push({
        code: "SHORT_STAY",
        label: `${primaryOffering.stayDaysMin}–${primaryOffering.stayDaysMax} days · ${primaryOffering.visitsCount} visits`,
      });
    }
  }

  // 5. Verified Accreditations (max 10 pts)
  if (clinic.activeAccreditationsCount > 0) {
    const accrPts = Math.min(10, clinic.activeAccreditationsCount * 5);
    score += accrPts;
    reasons.push({
      code: "VERIFIED_ACCREDITATION",
      label: "Verified health authority / international accreditation",
    });
  }

  // Hard cap: if a specific treatment was requested and the clinic does NOT offer it,
  // suitabilityScore can NEVER reach MIN_SCORE_FOR_BOOST (60), blocking any pay-to-win boost.
  const rawScore = Math.min(100, Math.max(0, score));
  const suitabilityScore =
    targetSlug && !clinic.offerings.some((o) => o.treatmentSlug === targetSlug)
      ? Math.min(50, rawScore)
      : rawScore;

  // Check boost eligibility (3 hard guards)
  const boostMatchesTreatment =
    activeBoost !== null &&
    (activeBoost.targetTreatmentId === null ||
      (primaryOffering !== null &&
        activeBoost.targetTreatmentId === primaryOffering.treatmentId));

  const eligibleForBoost =
    suitabilityScore >= MIN_SCORE_FOR_BOOST && boostMatchesTreatment;

  const boostDelta = eligibleForBoost
    ? Math.min(MAX_BOOST_DELTA, APPLIED_BOOST_DELTA)
    : 0;

  return {
    clinicId: clinic.clinicId,
    suitabilityScore,
    boostDelta,
    rankingScore: suitabilityScore + boostDelta,
    visibilityBoostApplied: boostDelta > 0,
    isFeaturedPartner: boostDelta > 0,
    boostId: boostDelta > 0 && activeBoost ? activeBoost.boostId : null,
    fitReasons: reasons.slice(0, 4),
  };
}
