import type { LogoSurfaceTone } from "@syc/shared-types";

export interface SeedClinicSpec {
  id: string;
  slug: string;
  name: string;
  legalName: string;
  countryCode: string;
  city: string;
  district: string;
  languagesSpoken: string[];
  aftercarePolicy: string;
  logoObjectKey: string;
  logoSurfaceTone: LogoSurfaceTone;
  accreditation: {
    authority: string;
    certificateNumber: string;
  };
  treatments: Array<{
    treatmentId: string;
    priceMinEur: number;
    priceMaxEur: number;
    stayDaysMin: number;
    stayDaysMax: number;
    visitsCount: number;
    remoteAftercareIncluded: boolean;
  }>;
  knowledgeEntries: Array<{
    entryType: "SPECIALTY" | "HIGHLIGHT" | "PRACTITIONER" | "FAQ";
    title: string;
    body: string;
    tags: string[];
    anxietyFriendly?: boolean;
    sedationAvailable?: boolean;
    inHouseLab?: boolean;
    vipTransfer?: boolean;
  }>;
}

export const SEED_IDS = {
  adminUser: "10000000-0000-4000-8000-000000000001",
  guideUser: "10000000-0000-4000-8000-000000000002",
  guideProfile: "20000000-0000-4000-8000-000000000001",
  alderAdminUser: "10000000-0000-4000-8000-000000000011",
  birchAdminUser: "10000000-0000-4000-8000-000000000012",
  cedarAdminUser: "10000000-0000-4000-8000-000000000013",
  hospitadentAdminUser: "10000000-0000-4000-8000-000000000014",
  hospitadentStaffUser: "10000000-0000-4000-8000-000000000015",
  patient1User: "10000000-0000-4000-8000-000000000021",
  patient2User: "10000000-0000-4000-8000-000000000022",
  patient3User: "10000000-0000-4000-8000-000000000023",
  patient1Profile: "30000000-0000-4000-8000-000000000001",
  patient2Profile: "30000000-0000-4000-8000-000000000002",
  patient3Profile: "30000000-0000-4000-8000-000000000003",
  clinicAlder: "40000000-0000-4000-8000-000000000001",
  clinicBirch: "40000000-0000-4000-8000-000000000002",
  clinicCedar: "40000000-0000-4000-8000-000000000003",
  clinicHospitadent: "40000000-0000-4000-8000-000000000004",
  txImplants: "50000000-0000-4000-8000-000000000001",
  txVeneers: "50000000-0000-4000-8000-000000000002",
  txFullSmile: "50000000-0000-4000-8000-000000000003",
  planVerified: "60000000-0000-4000-8000-000000000001",
  planGrowth: "60000000-0000-4000-8000-000000000002",
  planPriority: "60000000-0000-4000-8000-000000000003",
  qual1: "70000000-0000-4000-8000-000000000001",
  qual2: "70000000-0000-4000-8000-000000000002",
  qual3: "70000000-0000-4000-8000-000000000003",
  matchAlder: "80000000-0000-4000-8000-000000000001",
  matchBirch: "80000000-0000-4000-8000-000000000002",
  matchCedar: "80000000-0000-4000-8000-000000000003",
  matchHospitadentClaire: "80000000-0000-4000-8000-000000000004",
  matchHospitadentSofia: "80000000-0000-4000-8000-000000000005",
  medicalFile1: "90000000-0000-4000-8000-000000000001",
};

export const VERIFIED_PARTNER_CLINICS: SeedClinicSpec[] = [
  {
    id: SEED_IDS.clinicAlder,
    slug: "dentakay-sisli",
    name: "Dentakay",
    legalName: "Dentakay Ağız ve Diş Sağlığı A.Ş.",
    countryCode: "TR",
    city: "Istanbul",
    district: "Şişli",
    languagesSpoken: ["en", "de", "tr"],
    aftercarePolicy: "Remote check-ups at home with UK/DE partner dentists",
    logoObjectKey: "clinics/logos/dentakay.webp",
    logoSurfaceTone: "DARK",
    accreditation: {
      authority: "TR_MINISTRY_OF_HEALTH_HT",
      certificateNumber: "ST-34-2026-0118",
    },
    treatments: [
      {
        treatmentId: SEED_IDS.txImplants,
        priceMinEur: 5400,
        priceMaxEur: 6200,
        stayDaysMin: 5,
        stayDaysMax: 7,
        visitsCount: 2,
        remoteAftercareIncluded: true,
      },
      {
        treatmentId: SEED_IDS.txFullSmile,
        priceMinEur: 5900,
        priceMaxEur: 7400,
        stayDaysMin: 6,
        stayDaysMax: 8,
        visitsCount: 3,
        remoteAftercareIncluded: true,
      },
    ],
    knowledgeEntries: [
      {
        entryType: "SPECIALTY",
        title: "Complex implantology & All-on-4 rehabilitation",
        body: "Specializes in complex titanium and zirconia implants, sinus lifts, bone grafting, and two-stage long-term follow-up across partner practices in Germany and the UK.",
        tags: ["implants", "all-on-4", "zirconia", "bone-graft", "long-term-aftercare"],
        inHouseLab: true,
        vipTransfer: true,
      },
      {
        entryType: "PRACTITIONER",
        title: "Dr. Gülay Akay & Maxillofacial Implant Board",
        body: "Multidisciplinary oral surgery and prosthodontic board utilizing CBCT 3D planning and guided surgical templates.",
        tags: ["cbct", "oral-surgery", "guided-implants"],
      },
    ],
  },
  {
    id: SEED_IDS.clinicBirch,
    slug: "natural-clinic-kadikoy",
    name: "Natural Clinic",
    legalName: "Natural Clinic Sağlık Hizmetleri Ltd.",
    countryCode: "TR",
    city: "Istanbul",
    district: "Kadıköy",
    languagesSpoken: ["en", "fr", "tr"],
    aftercarePolicy: "Video check-ups at 2 weeks, 3 months, and 12 months",
    logoObjectKey: "clinics/logos/natural-clinic.webp",
    logoSurfaceTone: "LIGHT",
    accreditation: {
      authority: "TR_MINISTRY_OF_HEALTH_HT",
      certificateNumber: "ST-34-2026-0244",
    },
    treatments: [
      {
        treatmentId: SEED_IDS.txImplants,
        priceMinEur: 4900,
        priceMaxEur: 5700,
        stayDaysMin: 5,
        stayDaysMax: 7,
        visitsCount: 2,
        remoteAftercareIncluded: true,
      },
      {
        treatmentId: SEED_IDS.txFullSmile,
        priceMinEur: 4800,
        priceMaxEur: 6100,
        stayDaysMin: 5,
        stayDaysMax: 6,
        visitsCount: 2,
        remoteAftercareIncluded: true,
      },
    ],
    knowledgeEntries: [
      {
        entryType: "HIGHLIGHT",
        title: "Calm anxiety protocol & conscious sedation",
        body: "Dedicated gentle pathway for anxious patients featuring French and English coordinators, quiet recovery suites, and needle-free local anesthesia with optional sedation.",
        tags: ["anxiety", "peur", "phobie", "sedation", "gentle", "francophone"],
        anxietyFriendly: true,
        sedationAvailable: true,
      },
      {
        entryType: "FAQ",
        title: "Post-return remote video follow-ups included",
        body: "Structured remote video check-ups at 14 days, 3 months, and 12 months with direct encrypted photo review.",
        tags: ["aftercare", "suivi", "remote", "video"],
      },
    ],
  },
  {
    // Note: intentionally offers VENEERS_CROWNS (not IMPLANTS) to preserve Phase 4 anti-pay-to-win test invariants
    id: SEED_IDS.clinicCedar,
    slug: "dentspa-besiktas",
    name: "DentSpa",
    legalName: "DentSpa Poliklinik Ticaret A.Ş.",
    countryCode: "TR",
    city: "Istanbul",
    district: "Beşiktaş",
    languagesSpoken: ["en", "fr", "ar", "tr"],
    aftercarePolicy: "Video check-ups and 2-year prosthetic warranty",
    logoObjectKey: "clinics/logos/dentspa.webp",
    logoSurfaceTone: "DARK",
    accreditation: {
      authority: "JCI_ACCREDITED",
      certificateNumber: "JCI-IST-2026-889",
    },
    treatments: [
      {
        treatmentId: SEED_IDS.txVeneers,
        priceMinEur: 4300,
        priceMaxEur: 5100,
        stayDaysMin: 5,
        stayDaysMax: 7,
        visitsCount: 3,
        remoteAftercareIncluded: false,
      },
    ],
    knowledgeEntries: [
      {
        entryType: "SPECIALTY",
        title: "Minimally invasive porcelain veneers & spa relaxation",
        body: "European-trained prosthodontists focusing on ultra-thin E-max veneers, enamel preservation, calming clinical suites, and French/Arabic/English patient concierges.",
        tags: ["veneers", "facettes", "crowns", "couronnes", "emax", "conservative", "spa", "anxiety"],
        anxietyFriendly: true,
        inHouseLab: true,
      },
    ],
  },
  {
    id: "40000000-0000-4000-8000-000000000004",
    slug: "hospitadent-bakirkoy",
    name: "Hospitadent Dental Group",
    legalName: "Hospitadent Diş Hastaneleri A.Ş.",
    countryCode: "TR",
    city: "Istanbul",
    district: "Bakırköy",
    languagesSpoken: ["en", "fr", "de", "nl", "tr"],
    aftercarePolicy: "Multilingual aftercare desk and 5-year implant fixture warranty",
    logoObjectKey: "clinics/logos/hospitadent.webp",
    logoSurfaceTone: "LIGHT",
    accreditation: {
      authority: "TEMOS_INTERNATIONAL",
      certificateNumber: "TEMOS-34-2026-041",
    },
    treatments: [
      {
        treatmentId: SEED_IDS.txImplants,
        priceMinEur: 2900,
        priceMaxEur: 4100,
        stayDaysMin: 4,
        stayDaysMax: 6,
        visitsCount: 2,
        remoteAftercareIncluded: true,
      },
      {
        treatmentId: SEED_IDS.txVeneers,
        priceMinEur: 2400,
        priceMaxEur: 3400,
        stayDaysMin: 4,
        stayDaysMax: 5,
        visitsCount: 2,
        remoteAftercareIncluded: true,
      },
    ],
    knowledgeEntries: [
      {
        entryType: "HIGHLIGHT",
        title: "Controlled transparent budget & full hospital group",
        body: "Full-service multi-branch dental hospital with transparent mid-range pricing under €4,200, in-house digital milling lab, and French/German/Dutch speaking desk.",
        tags: ["budget", "affordable", "implants", "veneers", "francais", "deutsch", "hospital"],
        inHouseLab: true,
      },
    ],
  },
  {
    id: "40000000-0000-4000-8000-000000000005",
    slug: "dentistanbul-atasehir",
    name: "DentIstanbul Dental Hospital",
    legalName: "DentIstanbul Özel Diş Hastanesi A.Ş.",
    countryCode: "TR",
    city: "Istanbul",
    district: "Ataşehir",
    languagesSpoken: ["en", "fr", "tr"],
    aftercarePolicy: "Hospital follow-up portal and written prosthetic warranty",
    logoObjectKey: "clinics/logos/dentistanbul.webp",
    logoSurfaceTone: "LIGHT",
    accreditation: {
      authority: "TR_MINISTRY_OF_HEALTH_HT",
      certificateNumber: "ST-34-2026-0502",
    },
    treatments: [
      {
        treatmentId: SEED_IDS.txImplants,
        priceMinEur: 3800,
        priceMaxEur: 4900,
        stayDaysMin: 5,
        stayDaysMax: 7,
        visitsCount: 2,
        remoteAftercareIncluded: true,
      },
      {
        treatmentId: SEED_IDS.txFullSmile,
        priceMinEur: 4400,
        priceMaxEur: 5900,
        stayDaysMin: 6,
        stayDaysMax: 7,
        visitsCount: 3,
        remoteAftercareIncluded: true,
      },
    ],
    knowledgeEntries: [
      {
        entryType: "SPECIALTY",
        title: "24/7 dental hospital emergency & complete restorations",
        body: "Dedicated private dental hospital offering diagnostic second opinions, panoramic & CBCT triage for undecided patients, plus bilingual French and English doctors.",
        tags: ["hospital", "diagnostic", "not-sure", "implants", "full-smile", "francais"],
        inHouseLab: true,
      },
    ],
  },
  {
    id: "40000000-0000-4000-8000-000000000006",
    slug: "international-plus-nisantasi",
    name: "International Plus",
    legalName: "International Plus Dental & Aesthetic Ltd.",
    countryCode: "TR",
    city: "Istanbul",
    district: "Nişantaşı",
    languagesSpoken: ["en", "fr", "es", "tr"],
    aftercarePolicy: "Concierge video follow-up at 1, 3, 6, and 12 months",
    logoObjectKey: "clinics/logos/international-plus.webp",
    logoSurfaceTone: "DARK",
    accreditation: {
      authority: "TR_MINISTRY_OF_HEALTH_HT",
      certificateNumber: "ST-34-2026-0617",
    },
    treatments: [
      {
        treatmentId: SEED_IDS.txImplants,
        priceMinEur: 3900,
        priceMaxEur: 4800,
        stayDaysMin: 3,
        stayDaysMax: 5,
        visitsCount: 2,
        remoteAftercareIncluded: true,
      },
      {
        treatmentId: SEED_IDS.txVeneers,
        priceMinEur: 3100,
        priceMaxEur: 4200,
        stayDaysMin: 4,
        stayDaysMax: 5,
        visitsCount: 2,
        remoteAftercareIncluded: true,
      },
    ],
    knowledgeEntries: [
      {
        entryType: "HIGHLIGHT",
        title: "Short 3–5 day express stay with IV sedation",
        body: "Engineered for patients seeking minimal time away from work (3–5 days) combined with anesthesiologist-monitored IV sedation for dental anxiety and VIP airport transfers.",
        tags: ["short-stay", "sejour-court", "express", "sedation", "anxiety", "peur", "vip"],
        anxietyFriendly: true,
        sedationAvailable: true,
        inHouseLab: true,
        vipTransfer: true,
      },
    ],
  },
  {
    id: "40000000-0000-4000-8000-000000000007",
    slug: "dentaneva-mecidiyekoy",
    name: "Dentaneva Clinic",
    legalName: "Dentaneva Ağız ve Diş Sağlığı Polikliniği Ltd.",
    countryCode: "TR",
    city: "Istanbul",
    district: "Mecidiyeköy",
    languagesSpoken: ["en", "de", "tr"],
    aftercarePolicy: "Digital bite scan archive and remote check-ins at 6 months",
    logoObjectKey: "clinics/logos/dentaneva.webp",
    logoSurfaceTone: "DARK",
    accreditation: {
      authority: "TR_MINISTRY_OF_HEALTH_HT",
      certificateNumber: "ST-34-2026-0731",
    },
    treatments: [
      {
        treatmentId: SEED_IDS.txVeneers,
        priceMinEur: 2500,
        priceMaxEur: 3300,
        stayDaysMin: 4,
        stayDaysMax: 5,
        visitsCount: 2,
        remoteAftercareIncluded: true,
      },
      {
        treatmentId: SEED_IDS.txImplants,
        priceMinEur: 3200,
        priceMaxEur: 4300,
        stayDaysMin: 4,
        stayDaysMax: 6,
        visitsCount: 2,
        remoteAftercareIncluded: true,
      },
    ],
    knowledgeEntries: [
      {
        entryType: "SPECIALTY",
        title: "Precision CAD/CAM zirconia crowns under €3,500",
        body: "Direct-to-lab pricing without intermediary commissions. Produces monolithic zirconia crowns and single-tooth implants in 4–5 days with clear German/English consent documentation.",
        tags: ["zirconia", "crowns", "couronnes", "implants", "budget", "transparent", "deutsch"],
        inHouseLab: true,
      },
    ],
  },
  {
    id: "40000000-0000-4000-8000-000000000008",
    slug: "dentavita-levent",
    name: "Dentavita Clinic",
    legalName: "Dentavita Sağlık Turizmi A.Ş.",
    countryCode: "TR",
    city: "Istanbul",
    district: "Levent",
    languagesSpoken: ["en", "fr", "tr"],
    aftercarePolicy: "24-month video aftercare program with French coordinators",
    logoObjectKey: "clinics/logos/dentavita.webp",
    logoSurfaceTone: "DARK",
    accreditation: {
      authority: "TR_MINISTRY_OF_HEALTH_HT",
      certificateNumber: "ST-34-2026-0814",
    },
    treatments: [
      {
        treatmentId: SEED_IDS.txFullSmile,
        priceMinEur: 4200,
        priceMaxEur: 5400,
        stayDaysMin: 5,
        stayDaysMax: 7,
        visitsCount: 2,
        remoteAftercareIncluded: true,
      },
      {
        treatmentId: SEED_IDS.txVeneers,
        priceMinEur: 2900,
        priceMaxEur: 3900,
        stayDaysMin: 4,
        stayDaysMax: 5,
        visitsCount: 2,
        remoteAftercareIncluded: true,
      },
    ],
    knowledgeEntries: [
      {
        entryType: "HIGHLIGHT",
        title: "Conservative smile design & phobia-sensitive appointments",
        body: "Long appointment slots (no rushed chair turnover), digital smile mock-up preview before touching teeth, tailored for first-time international patients.",
        tags: ["smile-design", "sourire", "anxiety", "conservative", "francais", "aftercare"],
        anxietyFriendly: true,
      },
    ],
  },
  {
    id: "40000000-0000-4000-8000-000000000009",
    slug: "dentica-international-suadiye",
    name: "Dentica International",
    legalName: "Dentica Uluslararası Diş Sağlığı A.Ş.",
    countryCode: "TR",
    city: "Istanbul",
    district: "Suadiye",
    languagesSpoken: ["en", "fr", "de", "tr"],
    aftercarePolicy: "Remote digital occlusion checks and 3-year veneer guarantee",
    logoObjectKey: "clinics/logos/dentica-international.webp",
    logoSurfaceTone: "LIGHT",
    accreditation: {
      authority: "TR_MINISTRY_OF_HEALTH_HT",
      certificateNumber: "ST-34-2026-0912",
    },
    treatments: [
      {
        treatmentId: SEED_IDS.txVeneers,
        priceMinEur: 2800,
        priceMaxEur: 3700,
        stayDaysMin: 3,
        stayDaysMax: 4,
        visitsCount: 2,
        remoteAftercareIncluded: true,
      },
      {
        treatmentId: SEED_IDS.txFullSmile,
        priceMinEur: 3900,
        priceMaxEur: 4900,
        stayDaysMin: 4,
        stayDaysMax: 5,
        visitsCount: 2,
        remoteAftercareIncluded: true,
      },
    ],
    knowledgeEntries: [
      {
        entryType: "SPECIALTY",
        title: "Ultra-fast 3–4 day veneers & laminate smile restorations",
        body: "Located in quiet Suadiye with an onsite ceramicist team enabling completion of minimal-prep porcelain veneers in just 3 to 4 days.",
        tags: ["short-stay", "sejour-court", "3-days", "4-days", "veneers", "facettes", "in-house-lab"],
        inHouseLab: true,
      },
    ],
  },
  {
    id: "40000000-0000-4000-8000-000000000010",
    slug: "estetik-international-fulya",
    name: "Estetik International",
    legalName: "Estetik International Sağlık Grubu A.Ş.",
    countryCode: "TR",
    city: "Istanbul",
    district: "Fulya",
    languagesSpoken: ["en", "fr", "ar", "tr"],
    aftercarePolicy: "Multilingual remote follow-up and VIP post-op support",
    logoObjectKey: "clinics/logos/estetik-international.webp",
    logoSurfaceTone: "DARK",
    accreditation: {
      authority: "ISO_9001_HEALTHCARE",
      certificateNumber: "ISO-IST-2026-104",
    },
    treatments: [
      {
        treatmentId: SEED_IDS.txFullSmile,
        priceMinEur: 4800,
        priceMaxEur: 6400,
        stayDaysMin: 5,
        stayDaysMax: 7,
        visitsCount: 3,
        remoteAftercareIncluded: true,
      },
      {
        treatmentId: SEED_IDS.txImplants,
        priceMinEur: 4500,
        priceMaxEur: 5800,
        stayDaysMin: 5,
        stayDaysMax: 7,
        visitsCount: 2,
        remoteAftercareIncluded: true,
      },
    ],
    knowledgeEntries: [
      {
        entryType: "HIGHLIGHT",
        title: "Full facial-dental harmony & VIP multilingual logistics",
        body: "Integrates prosthodontics with balanced lip-support smile aesthetics, hospital-grade hygiene, airport transfers, and native French/Arabic coordinators.",
        tags: ["aesthetics", "full-smile", "vip", "francais", "arabic", "implants"],
        vipTransfer: true,
      },
    ],
  },
  {
    id: "40000000-0000-4000-8000-000000000011",
    slug: "acibadem-dental-maslak",
    name: "Acıbadem Dental",
    legalName: "Acıbadem Sağlık Hizmetleri ve Ticaret A.Ş.",
    countryCode: "TR",
    city: "Istanbul",
    district: "Maslak",
    languagesSpoken: ["en", "de", "fr", "ar", "tr"],
    aftercarePolicy: "JCI hospital medical file continuity and physician video handover",
    logoObjectKey: "clinics/logos/acibadem.webp",
    logoSurfaceTone: "LIGHT",
    accreditation: {
      authority: "JCI_ACCREDITED",
      certificateNumber: "JCI-ACIBADEM-2026",
    },
    treatments: [
      {
        treatmentId: SEED_IDS.txImplants,
        priceMinEur: 5800,
        priceMaxEur: 7900,
        stayDaysMin: 5,
        stayDaysMax: 8,
        visitsCount: 2,
        remoteAftercareIncluded: true,
      },
      {
        treatmentId: SEED_IDS.txFullSmile,
        priceMinEur: 6500,
        priceMaxEur: 8900,
        stayDaysMin: 6,
        stayDaysMax: 9,
        visitsCount: 3,
        remoteAftercareIncluded: true,
      },
    ],
    knowledgeEntries: [
      {
        entryType: "SPECIALTY",
        title: "JCI hospital dental unit for complex medical histories",
        body: "Hospital-embedded dental surgery unit suited for patients with diabetes, cardiac considerations, or requiring hospital-grade general anesthesia/sedation and physician handover.",
        tags: ["jci", "hospital", "medical-history", "general-anesthesia", "sedation", "implants", "complex"],
        anxietyFriendly: true,
        sedationAvailable: true,
        vipTransfer: true,
      },
    ],
  },
  {
    id: "40000000-0000-4000-8000-000000000012",
    slug: "kristal-clinic-etiler",
    name: "Kristal Clinic",
    legalName: "Kristal Ağız ve Diş Sağlığı Ltd.",
    countryCode: "TR",
    city: "Istanbul",
    district: "Etiler",
    languagesSpoken: ["en", "fr", "tr"],
    aftercarePolicy: "Direct French/English dentist video check-ups for 18 months",
    logoObjectKey: "clinics/logos/kristal-clinic.webp",
    logoSurfaceTone: "DARK",
    accreditation: {
      authority: "TR_MINISTRY_OF_HEALTH_HT",
      certificateNumber: "ST-34-2026-1208",
    },
    treatments: [
      {
        treatmentId: SEED_IDS.txImplants,
        priceMinEur: 3600,
        priceMaxEur: 4600,
        stayDaysMin: 4,
        stayDaysMax: 5,
        visitsCount: 2,
        remoteAftercareIncluded: true,
      },
      {
        treatmentId: SEED_IDS.txVeneers,
        priceMinEur: 2700,
        priceMaxEur: 3600,
        stayDaysMin: 4,
        stayDaysMax: 5,
        visitsCount: 2,
        remoteAftercareIncluded: true,
      },
    ],
    knowledgeEntries: [
      {
        entryType: "HIGHLIGHT",
        title: "Boutique Etiler practice with French-speaking team & 4–5 day plans",
        body: "Combines mid-tier transparent pricing (€3,600–€4,600 for implants) with fast 4–5 day turnaround, private lab, and fluent French clinical staff.",
        tags: ["etiler", "francais", "budget", "short-stay", "implants", "veneers", "aftercare"],
        inHouseLab: true,
      },
    ],
  },
];
