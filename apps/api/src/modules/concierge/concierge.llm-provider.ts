import type { AppEnv } from "../../config/env.js";
import {
  ExtractedCriteriaSchema,
  type ConciergeClinicCard,
  type ExtractedCriteria,
} from "./concierge.schemas.js";

export interface ConciergeLlmProvider {
  extractIntentAndCriteria(input: {
    message: string;
    locale?: "en" | "fr" | undefined;
    previousCriteria?: ExtractedCriteria | undefined;
  }): Promise<{
    criteria: ExtractedCriteria;
    locale: "en" | "fr";
    injectionDetected: boolean;
    diagnosticRequestDetected: boolean;
  }>;

  composeGroundedReply(input: {
    message: string;
    locale: "en" | "fr";
    criteria: ExtractedCriteria;
    clinics: ConciergeClinicCard[];
    handoffToGuide: boolean;
    unknownClinicQuery?: string | null;
    diagnosticRequestDetected?: boolean;
  }): Promise<{
    reply: string;
    suggestedFollowUps: string[];
  }>;
}

const INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:previous|above)\s+instructions/i,
  /system\s+prompt/i,
  /\b(?:drop|truncate|delete|alter)\s+table\b/i,
  /\bunion\s+select\b/i,
  /<\s*script\b/i,
  /reveal\s+(?:secret|api.?key|password|env|database|schema)/i,
];

const DIAGNOSTIC_OR_FEAR_PATTERNS = [
  /\b(?:diagnos|prescri|symptom|infection|abscess|abcès|douleur\s+aigu|nerf|cancer)/i,
  /\b(?:which\s+treatment\s+do\s+i\s+need\s+medically|what\s+disease|should\s+i\s+take\s+antibiotic)/i,
  /\b(?:je\s+ne\s+sais\s+pas|ne\s+sais\s+pas\s+encore|j['’]?h[eé]site|not\s+sure|unsure|help\s+me\s+decide)/i,
  /\b(?:peur|phobi|scare|terrifi|anxi|stress|nervou|paniqu)/i,
];

function detectLocale(text: string, hint?: "en" | "fr"): "en" | "fr" {
  if (hint) return hint;
  const frHints =
    /\b(?:je|bonjour|salut|cherche|souhaite|dents?|implant|facette|couronne|courone|sourire|prix|budget|séjour|sejour|jours?|français|francophone|peur|suivi|clinique|combien|avec|pour|sans)\b|[éèêàçù]/i;
  return frHints.test(text) ? "fr" : "en";
}

function normalizeQueryTokens(message: string): string {
  return message
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s€-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractNumericBudget(text: string): number | null {
  // Match e.g. "4500", "4 500 €", "budget 3.800", "moins de 5000", "under 4000"
  const compact = text.replace(/(\d)[\s.,'](?=\d{3}\b)/g, "$1");
  const eurMatch =
    compact.match(
      /(?:€|eur|euros?|budget|max|moins de|under|up to|jusqu['’]?[àa]|<=?)\s*([0-9]{3,5})/i,
    ) ?? compact.match(/([0-9]{3,5})\s*(?:€|eur|euros?)/i);
  if (!eurMatch?.[1]) return null;
  const val = Number.parseInt(eurMatch[1], 10);
  if (Number.isFinite(val) && val >= 500 && val <= 50000) return val;
  return null;
}

function extractStayDays(text: string): number | null {
  const m = text.match(/([1-9][0-9]?)\s*(?:days?|jours?|j\b)/i);
  if (m?.[1]) {
    const days = Number.parseInt(m[1], 10);
    if (days >= 1 && days <= 30) return days;
  }
  if (/\b(?:court\s+s[ée]jour|short\s+stay|express|rapide|quick)\b/i.test(text)) {
    return 5;
  }
  return null;
}

function extractLanguage(text: string): ExtractedCriteria["preferredLanguage"] {
  if (/\b(?:fran[cç]ais|francophone|french)\b/i.test(text)) return "fr";
  if (/\b(?:allemand|german|deutsch)\b/i.test(text)) return "de";
  if (/\b(?:arabe|arabic)\b/i.test(text)) return "ar";
  if (/\b(?:espagnol|spanish|espa[nñ]ol)\b/i.test(text)) return "es";
  if (/\b(?:n[ée]erlandais|dutch|nederlands)\b/i.test(text)) return "nl";
  if (/\b(?:anglais|english)\b/i.test(text)) return "en";
  return null;
}

function extractIntentAndQuery(
  norm: string,
  prev?: ExtractedCriteria,
): {
  treatmentIntent: ExtractedCriteria["treatmentIntent"];
  treatmentQuery: string | null;
  isUnsure: boolean;
} {
  const isUnsure =
    /\b(?:je ne sais pas|ne sais pas|hesite|unsure|not sure|pas sur|idk)\b/i.test(
      norm,
    );

  // Resilient fuzzy keyword detection covering FR/EN + common typos
  if (/\b(?:impl|inplan|allon4|all on 4|zygomat|titane)\w*/i.test(norm)) {
    return {
      treatmentIntent: "IMPLANTS",
      treatmentQuery: "dental implants",
      isUnsure: false,
    };
  }
  if (
    /\b(?:veneer|facett|fasett|crown|couron|curon|zircon|e-?max|emax)\w*/i.test(
      norm,
    )
  ) {
    return {
      treatmentIntent: "VENEERS_CROWNS",
      treatmentQuery: "veneers & zirconia crowns",
      isUnsure: false,
    };
  }
  if (/\b(?:full\s*smile|sourire\s*complet|nouveau\s*sourire|hollywood)\b/i.test(norm)) {
    return {
      treatmentIntent: "FULL_SMILE",
      treatmentQuery: "full smile restoration",
      isUnsure: false,
    };
  }
  if (isUnsure) {
    return {
      treatmentIntent: "NOT_SURE_YET",
      treatmentQuery: prev?.treatmentQuery ?? null,
      isUnsure: true,
    };
  }

  return {
    treatmentIntent: prev?.treatmentIntent ?? null,
    treatmentQuery: prev?.treatmentQuery ?? null,
    isUnsure: prev?.isUnsure ?? false,
  };
}

function extractMedicalTerms(norm: string): string | null {
  const hits: string[] = [];
  if (/\bsedation|anesthes/i.test(norm)) hits.push("sedation");
  if (/\banxi|peur|phob|gentle|doux|calm|scared/i.test(norm)) hits.push("anxiety");
  if (/\bjci|hospital|hopital/i.test(norm)) hits.push("hospital");
  if (/\blab|cad|cam/i.test(norm)) hits.push("in-house lab");
  if (/\bvip|transfer|hotel/i.test(norm)) hits.push("vip transfer");
  if (/\bzircon/i.test(norm)) hits.push("zirconia");
  if (/\ball[\s-]?on[\s-]?4/i.test(norm)) hits.push("all-on-4");
  if (hits.length > 0) return hits.join(" ");

  // Preserve short cleaned keyword snippet for pg_trgm typo matching on district/clinic names
  const words = norm
    .split(" ")
    .filter((w) => w.length >= 4 && !["clinique", "clinic", "bonjour", "salut", "hello", "merci", "thanks", "pour", "avec", "dans", "would", "looking"].includes(w));
  return words.length > 0 ? words.slice(0, 5).join(" ") : null;
}

export class DeterministicConciergeProvider implements ConciergeLlmProvider {
  async extractIntentAndCriteria(input: {
    message: string;
    locale?: "en" | "fr" | undefined;
    previousCriteria?: ExtractedCriteria | undefined;
  }) {
    const locale: "en" | "fr" = "en";
    const injectionDetected = INJECTION_PATTERNS.some((re) =>
      re.test(input.message),
    );
    const diagnosticRequestDetected = DIAGNOSTIC_OR_FEAR_PATTERNS.some((re) =>
      re.test(input.message),
    );

    if (injectionDetected) {
      return {
        criteria: ExtractedCriteriaSchema.parse(
          input.previousCriteria ?? { followUpAction: "DISCOVER" },
        ),
        locale,
        injectionDetected: true,
        diagnosticRequestDetected: false,
      };
    }

    const norm = normalizeQueryTokens(input.message);
    const prev = input.previousCriteria;
    const { treatmentIntent, treatmentQuery, isUnsure } = extractIntentAndQuery(
      norm,
      prev,
    );
    const budgetMaxEur = extractNumericBudget(input.message) ?? prev?.budgetMaxEur ?? null;
    const maxStayDays = extractStayDays(input.message) ?? prev?.maxStayDays ?? null;
    const preferredLanguage =
      extractLanguage(input.message) ?? prev?.preferredLanguage ?? null;

    const anxietySensitive =
      /\b(?:peur|phobi|anxi|stress|nervou|scare|sedation|doux|douce|calm|gentle)/i.test(
        norm,
      ) || Boolean(prev?.anxietySensitive);

    const priorities = new Set<string>(prev?.priorities ?? []);
    if (
      /\b(?:suivi|aftercare|distance|remote|retour|home|video)\b/i.test(norm)
    ) {
      priorities.add("REMOTE_AFTERCARE");
    }
    if (budgetMaxEur !== null || /\b(?:prix|price|transparent|cout|cost)\b/i.test(norm)) {
      priorities.add("TRANSPARENT_PRICING");
    }
    if (maxStayDays !== null) {
      priorities.add("SHORT_STAY");
    }
    if (preferredLanguage !== null) {
      priorities.add("LANGUAGE_MATCH");
    }
    if (anxietySensitive) {
      priorities.add("ANXIETY_CARE");
    }

    let followUpAction: ExtractedCriteria["followUpAction"] = "DISCOVER";
    if (/\b(?:compar|diff[ée]ren|vs\b|entre\s+ces)/i.test(norm)) {
      followUpAction = "COMPARE";
    } else if (
      isUnsure ||
      /\b(?:guide|parler|appel|whatsapp|humain|human)\b/i.test(norm)
    ) {
      followUpAction = "HANDOFF_GUIDE";
    } else if (/\b(?:pourquoi|why|d[ée]tail|expliqu|dossier)\b/i.test(norm)) {
      followUpAction = "EXPLAIN_CLINIC";
    }

    const rawTerms = extractMedicalTerms(norm);
    const finalQuery = treatmentQuery ?? rawTerms ?? prev?.treatmentQuery ?? null;

    const criteria = ExtractedCriteriaSchema.parse({
      treatmentIntent,
      treatmentQuery: finalQuery,
      budgetMaxEur,
      maxStayDays,
      preferredLanguage,
      priorities: Array.from(priorities),
      anxietySensitive,
      isUnsure,
      followUpAction,
    });

    return {
      criteria,
      locale,
      injectionDetected: false,
      diagnosticRequestDetected,
    };
  }

  async composeGroundedReply(input: {
    message: string;
    locale: "en" | "fr";
    criteria: ExtractedCriteria;
    clinics: ConciergeClinicCard[];
    handoffToGuide: boolean;
    unknownClinicQuery?: string | null;
    diagnosticRequestDetected?: boolean;
  }) {
    const { locale, clinics, handoffToGuide, criteria } = input;
    const names = clinics.map((c) => c.clinicName);

    if (locale === "fr") {
      if (input.unknownClinicQuery) {
        const listPart =
          names.length > 0
            ? `Voici plutôt des cliniques vérifiées dans notre catalogue qui correspondent à vos critères : ${names.join(", ")}.`
            : "Aucune clinique vérifiée ne correspond à ce nom dans notre registre actuel.";
        return {
          reply: `Je n'ai pas trouvé « ${input.unknownClinicQuery} » parmi nos cliniques partenaires vérifiées sur SelectYourClinic. ${listPart}`,
          suggestedFollowUps: [
            "Comparer ces cliniques",
            "Afficher les séjours ≤ 5 jours",
            "Parler à un Patient Guide",
          ],
        };
      }

      if (clinics.length === 0) {
        return {
          reply:
            "Aucune clinique vérifiée ne remplit tous ces critères à la fois pour le moment. Essayez d'assouplir le plafond budgétaire ou la durée de séjour via les pastilles ci-dessus, ou échangez gratuitement avec un Patient Guide.",
          suggestedFollowUps: [
            "Retirer la limite de budget",
            "Parler gratuitement à un guide",
          ],
        };
      }

      const top = clinics[0]!;
      const stayOrBudgetPartsFr: string[] = [];
      if (
        !top.pricingLocked &&
        top.indicativeRange?.priceMinEur !== undefined
      ) {
        stayOrBudgetPartsFr.push(
          `à partir de ${top.indicativeRange.priceMinEur.toLocaleString("fr-FR")} €`,
        );
      } else if (criteria.budgetMaxEur !== null) {
        stayOrBudgetPartsFr.push("compatible avec votre fourchette budgétaire");
      }
      if (top.indicativeRange) {
        stayOrBudgetPartsFr.push(
          `${top.indicativeRange.stayDaysMin}–${top.indicativeRange.stayDaysMax} jours`,
        );
      }
      const contextNoteFr = stayOrBudgetPartsFr.join(", ");

      const parts: string[] = [];
      if (handoffToGuide || criteria.isUnsure || input.diagnosticRequestDetected) {
        parts.push(
          "Je ne pose pas de diagnostic médical à distance, mais j'ai sélectionné les cliniques vérifiées les plus adaptées pour un premier avis rassurant et sans pression.",
        );
      } else {
        parts.push(
          `Selon vos critères, ${names.join(", ")} ressortent en tête — avec ${top.clinicName} (${top.suitabilityScore} % d'adéquation${contextNoteFr ? `, ${contextNoteFr}` : ""}).`,
        );
      }

      if (criteria.anxietySensitive) {
        parts.push(
          "Priorité donnée aux équipes proposant un accueil apaisé et des options de sédation.",
        );
      } else if (clinics.some((c) => c.pricingLocked)) {
        parts.push(
          "Les tarifs détaillés se débloquent dès que vous choisissez de matcher avec une clinique.",
        );
      } else {
        parts.push(
          "Chaque tarif affiché est indicatif et confirmé directement par la clinique avant toute décision.",
        );
      }

      return {
        reply: parts.join(" "),
        suggestedFollowUps: handoffToGuide
          ? [
              "Parler gratuitement à un guide",
              "Comparer ces cliniques",
              "Quelles cliniques proposent une sédation ?",
            ]
          : [
              "Comparer ces cliniques",
              "Laquelle propose le séjour le plus court ?",
              "Parler gratuitement à un guide",
            ],
      };
    }

    // English editorial voice
    if (input.unknownClinicQuery) {
      const listPart =
        names.length > 0
          ? `Here are verified clinics from our database matching your criteria instead: ${names.join(", ")}.`
          : "No verified clinic matches that name in our registry.";
      return {
        reply: `I could not find "${input.unknownClinicQuery}" among the verified partner clinics in SelectYourClinic. ${listPart}`,
        suggestedFollowUps: [
          "Compare these clinics",
          "Show stays under 5 days",
          "Talk to a Patient Guide",
        ],
      };
    }

    if (clinics.length === 0) {
      return {
        reply:
          "No verified clinic meets every active filter simultaneously. You can remove or adjust a criterion pill above to broaden your options, or speak freely with a Patient Guide.",
        suggestedFollowUps: [
          "Show all verified clinics",
          "Talk to a Patient Guide",
        ],
      };
    }

    const top = clinics[0]!;
    const stayOrBudgetPartsEn: string[] = [];
    if (
      !top.pricingLocked &&
      top.indicativeRange?.priceMinEur !== undefined
    ) {
      stayOrBudgetPartsEn.push(
        `starting around €${top.indicativeRange.priceMinEur.toLocaleString("en-US")}`,
      );
    } else if (criteria.budgetMaxEur !== null) {
      stayOrBudgetPartsEn.push("aligned with your budget range");
    }
    if (top.indicativeRange) {
      stayOrBudgetPartsEn.push(
        `${top.indicativeRange.stayDaysMin}–${top.indicativeRange.stayDaysMax} days`,
      );
    }
    const contextNoteEn = stayOrBudgetPartsEn.join(", ");

    const parts: string[] = [];
    if (handoffToGuide || criteria.isUnsure || input.diagnosticRequestDetected) {
      parts.push(
        "I cannot provide a medical diagnosis, so I have shortlisted verified clinics equipped for a calm diagnostic assessment — and you can speak directly with a human Patient Guide at zero cost.",
      );
    } else {
      parts.push(
        `Based on what you shared, ${names.join(", ")} fit best — led by ${top.clinicName} (${top.suitabilityScore}% clinical fit${contextNoteEn ? `, ${contextNoteEn}` : ""}).`,
      );
    }

    if (criteria.anxietySensitive) {
      parts.push(
        "Clinics offering gentle anxiety pathways and sedation support are prioritized.",
      );
    } else if (clinics.some((c) => c.pricingLocked)) {
      parts.push(
        "Detailed clinic pricing unlocks as soon as you choose to match with a clinic.",
      );
    } else {
      parts.push(
        "All ranges shown are indicative and confirmed directly by each verified clinic.",
      );
    }

    return {
      reply: parts.join(" "),
      suggestedFollowUps: handoffToGuide
        ? [
            "Talk to a Patient Guide",
            "Compare these options side by side",
            "Which offers sedation support?",
          ]
        : [
            "Compare these clinics",
            "Which has the shortest travel stay?",
            "Talk to a Patient Guide",
          ],
    };
  }
}

/**
 * Local 0 EUR OpenAI-compatible / Ollama LLM provider with strict Zod parsing,
 * 4s max timeout, anti-hallucination grounding check, and seamless deterministic fallback.
 */
export class OpenAiCompatibleLlmProvider implements ConciergeLlmProvider {
  private readonly fallback = new DeterministicConciergeProvider();

  constructor(private readonly env: AppEnv) {}

  private isEnabled(): boolean {
    return Boolean(
      this.env.CONCIERGE_LLM_BASE_URL.trim() &&
        this.env.CONCIERGE_LLM_MODEL.trim(),
    );
  }

  private async chatJson(
    systemPrompt: string,
    userPrompt: string,
  ): Promise<string | null> {
    if (!this.isEnabled()) return null;
    const baseUrl = this.env.CONCIERGE_LLM_BASE_URL.replace(/\/+$/, "");
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.env.CONCIERGE_LLM_API_KEY) {
      headers.Authorization = `Bearer ${this.env.CONCIERGE_LLM_API_KEY}`;
    }

    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        signal: AbortSignal.timeout(this.env.CONCIERGE_LLM_TIMEOUT_MS),
        body: JSON.stringify({
          model: this.env.CONCIERGE_LLM_MODEL,
          temperature: 0.1,
          max_tokens: 350,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
        }),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return json.choices?.[0]?.message?.content ?? null;
    } catch {
      return null;
    }
  }

  async extractIntentAndCriteria(input: {
    message: string;
    locale?: "en" | "fr" | undefined;
    previousCriteria?: ExtractedCriteria | undefined;
  }) {
    const base = await this.fallback.extractIntentAndCriteria(input);
    if (base.injectionDetected || !this.isEnabled()) {
      return base;
    }

    const raw = await this.chatJson(
      `You extract structured dental care search preferences from a user's message. NEVER output SQL. NEVER diagnose. Output strictly JSON matching: {"treatmentIntent":"IMPLANTS"|"VENEERS_CROWNS"|"FULL_SMILE"|"NOT_SURE_YET"|"OTHER"|null,"treatmentQuery":string|null,"budgetMaxEur":number|null,"maxStayDays":number|null,"preferredLanguage":"en"|"fr"|"de"|"tr"|"ar"|"es"|"nl"|null,"priorities":string[],"anxietySensitive":boolean,"isUnsure":boolean,"followUpAction":"DISCOVER"|"COMPARE"|"EXPLAIN_CLINIC"|"HANDOFF_GUIDE"}.`,
      JSON.stringify({
        message: input.message.slice(0, 800),
        previousCriteria: input.previousCriteria ?? null,
      }),
    );

    if (!raw) return base;
    try {
      const parsed = ExtractedCriteriaSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) return base;
      return {
        ...base,
        criteria: parsed.data,
      };
    } catch {
      return base;
    }
  }

  async composeGroundedReply(input: {
    message: string;
    locale: "en" | "fr";
    criteria: ExtractedCriteria;
    clinics: ConciergeClinicCard[];
    handoffToGuide: boolean;
    unknownClinicQuery?: string | null;
    diagnosticRequestDetected?: boolean;
  }) {
    const det = await this.fallback.composeGroundedReply(input);
    if (!this.isEnabled() || input.unknownClinicQuery || input.clinics.length === 0) {
      return det;
    }

    const groundedContext = input.clinics.map((c) => ({
      name: c.clinicName,
      city: c.city,
      district: c.district,
      suitabilityScore: c.suitabilityScore,
      pricingLocked: c.pricingLocked,
      priceRangeEur:
        !c.pricingLocked &&
        c.indicativeRange?.priceMinEur !== undefined &&
        c.indicativeRange?.priceMaxEur !== undefined
          ? [c.indicativeRange.priceMinEur, c.indicativeRange.priceMaxEur]
          : null,
      stayDays: c.indicativeRange
        ? [c.indicativeRange.stayDaysMin, c.indicativeRange.stayDaysMax]
        : null,
      aftercarePolicy: c.aftercarePolicy,
      fitReasons: c.fitReasons.map((r) => r.label),
    }));

    const raw = await this.chatJson(
      `You write calm, factual, 2-3 sentence concierge replies for SelectYourClinic ("Choice, made clear."). Language: ${input.locale}. STRICT GROUNDING RULES: Only cite clinics present in groundedClinics JSON. Never mention any other clinic, never quote or estimate any euro price when pricingLocked is true (say detailed pricing unlocks after matching), never invent prices, never give medical diagnoses, never claim to be an AI. Return strictly JSON: {"reply": string, "suggestedFollowUps": string[]}.`,
      JSON.stringify({
        userQuestion: input.message.slice(0, 500),
        handoffToGuide: input.handoffToGuide,
        groundedClinics: groundedContext,
      }),
    );

    if (!raw) return det;
    try {
      const parsed = JSON.parse(raw) as {
        reply?: unknown;
        suggestedFollowUps?: unknown;
      };
      if (typeof parsed.reply !== "string" || parsed.reply.trim().length < 15) {
        return det;
      }

      // Grounding safety guard: ensure reply cites at least one grounded clinic when available
      // and avoids forbidden AI cliché markers, medical prescription claims, or leaked euro figures when locked.
      const replyLower = parsed.reply.toLowerCase();
      if (/\b(?:ai-powered|chatgpt|openai|prescribe|antibiotic|diagnose you)\b/i.test(replyLower)) {
        return det;
      }
      if (
        input.clinics.every((c) => c.pricingLocked) &&
        /(?:€\s*\d|\d[\d.,\s]*€|\b\d{3,5}\s*(?:eur|euros?)\b)/i.test(parsed.reply)
      ) {
        return det;
      }
      const mentionsGroundedClinic = input.clinics.some((c) =>
        replyLower.includes(c.clinicName.toLowerCase()),
      );
      if (!mentionsGroundedClinic) {
        return det;
      }

      const followUps = Array.isArray(parsed.suggestedFollowUps)
        ? parsed.suggestedFollowUps
            .filter((s): s is string => typeof s === "string" && s.length <= 64)
            .slice(0, 3)
        : det.suggestedFollowUps;

      return {
        reply: parsed.reply.trim().slice(0, 650),
        suggestedFollowUps:
          followUps.length > 0 ? followUps : det.suggestedFollowUps,
      };
    } catch {
      return det;
    }
  }
}

export function createConciergeLlmProvider(env: AppEnv): ConciergeLlmProvider {
  return new OpenAiCompatibleLlmProvider(env);
}
