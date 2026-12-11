# 05 — Structure Monorepo, Roadmap d'Implémentation & Definition of Done

---

## 1. Structure Cible du Monorepo

```text
select-your-clinic/
├── package.json                     # Workspace racine (pnpm + turbo scripts)
├── pnpm-workspace.yaml              # Déclaration apps/* et packages/*
├── turbo.json                       # Pipeline build / lint / typecheck / test
├── tsconfig.base.json               # TypeScript strict (noUncheckedIndexedAccess, exactOptionalPropertyTypes)
├── .nvmrc                           # Node.js 22 LTS
├── .gitignore
├── SYC-Essentials/                  # Source immuable des assets de marque (logos, icônes, guide, vidéos)
├── docs/
│   └── architecture/                # Livrables Phase 1 (00 à 05)
├── packages/
│   └── shared-types/                # Rôles RBAC, schémas Zod I/O, enums états match, tokens design
├── apps/
│   ├── api/                         # Fastify v5 + Drizzle ORM + BullMQ Workers
│   │   ├── src/
│   │   │   ├── config/              # Env validation Zod, KMS, Redis, S3 clients
│   │   │   ├── db/                  # Schéma Drizzle, migrations SQL + politiques RLS
│   │   │   ├── modules/             # auth, patients, clinics, matching, vault, billing, guides, audit
│   │   │   └── workers/             # scan ClamAV, EXIF strip, webhooks Stripe/WhatsApp
│   │   └── tests/                   # Tests unitaires, intégration RLS multi-tenant, invariants matching
│   └── web/                         # Next.js App Router (Patient, Portail Clinique B2B, Console Guide)
└── infra/
    ├── docker/                      # Stack dev locale (Postgres 16, Redis 7, MinIO, ClamAV)
    ├── terraform/                   # AWS eu-central-1 (VPC, RDS, ElastiCache, S3, KMS) + Cloudflare R2
    └── cloudflare/                  # Règles WAF, TLS 1.3, headers sécurité
```

---

## 2. Roadmap Phased & Critères d'Acceptation (*Definition of Done*)

### Phase 2 — Schéma de Base de Données, Migrations & Isolation RLS
- **Objectif :** Traduire `03-domain-and-data-model-draft.md` en schéma SQL/Drizzle complet et prouver l'isolation multi-tenant au niveau PostgreSQL.
- **Livrables :** Stack Docker dev (`Postgres 16` + `Redis 7` + `MinIO` + `ClamAV`), migrations Drizzle, politiques `FORCE ROW LEVEL SECURITY`, rôle non-superuser `syc_app`, seed réaliste (cliniques fictives Alder/Birch/Cedar pour tests uniquement en environnement dev), et package `@syc/shared-types`.
- **Definition of Done (DoD) :**
  - `pnpm typecheck` et migrations SQL passent à blanc sur base vierge.
  - Suite de tests automatisés prouvant que `Clinic A` sous rôle `syc_app` reçoit `0` ligne en tentant d'accéder aux données/leads/crédits/documents de `Clinic B`.
  - Contrainte `credit_ledger.balance_after >= 0` et immutabilité `INSERT`-only de `security_audit_logs` validées par tests SQL négatifs.

### Phase 3 — Noyau API, Auth/MFA, Moteur de Matching & Vault Médical
- **Objectif :** Construire l'ensemble du backend Fastify sans aucune façade UI.
- **Livrables :**
  - Module Auth (Argon2id, JWT EdDSA 10 min, Refresh rotatif avec détection de réutilisation, TOTP obligatoire pour rôles staff/clinique/guide/admin, rate-limiting Redis).
  - Module Qualification (4 étapes versionnées) + Moteur de Matching explicable (*"Why it fits"*) + invariants anti-pay-to-play.
  - Module Medical Vault (KMS Envelope Encryption DEK, pre-signed PUT quarantaine, worker magic bytes + `sharp` strip EXIF + ClamAV, consentement granulaire + révocation, pre-signed GET 60s + audit log).
- **Definition of Done (DoD) :**
  - Spec OpenAPI 3.1 générée et validée.
  - Tests d'intégration couvrant : rejeu de refresh token → révocation famille ; upload polyglot/EICAR → bloqué en quarantaine ; clinique boostée à faible `suitability_score` → jamais promue *"Best fit"* ; révocation consentement → `403` immédiat sur `/vault/documents/:id/url`.
  - Couverture de tests critiques ≥ 85 % sur `auth`, `matching`, `vault`, `billing`.

### Phase 4 — Monétisation B2B (Stripe) & Pont Patient Guide (WhatsApp / Téléphonie)
- **Objectif :** Activer les flux B2B monétisés et le support humain multilingue en temps réel.
- **Livrables :**
  - Intégration Stripe Billing (*Verified*, *Growth*, *Priority*, packs de crédits) + webhook handler idempotent + réconciliation.
  - Gateway temps réel (SSE/WebSocket sur Redis Adapter) pour messagerie sécurisée.
  - Pont WhatsApp Business Cloud API + Twilio Voice (masquage numéro, zéro PHI transmis hors portail).
- **Definition of Done (DoD) :**
  - Test de concurrence (20 requêtes parallèles de déblocage de lead sur un solde de 1 crédit) : exactement 1 succès et 19 échecs propres (`402/409`), zéro solde négatif.
  - Rejeu du même `stripe_event_id` 5× : crédit ajouté exactement 1 fois.
  - Tests webhook WhatsApp avec signature HMAC invalide → `401` rejeté ; vérification qu'aucune pièce médicale n'est transmise vers Meta/Twilio.

### Phase 5 — Design System & Application Web Patient / Clinique / Guide (`@syc/web`)
- **Objectif :** Implémenter les interfaces Next.js fidèles à `04-design-system-spec-from-brand.md` connectées à l'API réelle (aucune donnée mockée en prod).
- **Livrables :**
  - Tokens CSS officiels (`#F3ECE1`, `#1D3B2F`, `#C4693F`, etc.), polices `Figtree` & `Fraunces Italic` auto-hébergées `.woff2`.
  - Parcours Patient (landing, qualification 4 étapes, résultats & comparaison, dépôt sécurisé radios, chat/guide).
  - Portail Clinique B2B (onboarding KYB, catalogue, gestion leads matchés, offres, facturation Stripe, 2FA).
  - Console Patient Guide & Back-office Modération/KYB.
- **Definition of Done (DoD) :**
  - Audits Lighthouse Mobile & Desktop ≥ 95 Performance / 100 Accessibilité / 100 Best Practices.
  - Zéro requête réseau tierce vers Google Fonts ; CSP stricte active sans `unsafe-inline` script.
  - Tests E2E Playwright sur les 2 layouts natifs (`375px` mobile & `1280px` desktop).

### Phase 6 — Durcissement Sécurité, Tests de Charge & Conformité RGPD / KVKK
- **Objectif :** Valider la résilience avant ouverture au trafic médical réel.
- **Livrables :** Scanners SAST/DAST (Semgrep, OWASP ZAP), tests d'intrusion IDOR/XSS/SSRF, tests de charge (k6), procédure automatisée d'effacement RGPD Art. 17 (crypto-shredding DEK), registre des traitements & DPIA.
- **Definition of Done (DoD) :**
  - Zéro vulnérabilité Critique ou Haute ouverte ; script de crypto-shredding vérifié (données illisibles après destruction DEK).
  - Temps de réponse API P95 `< 200 ms` sous charge nominale.

### Phase 7 — Infrastructure Production EU (`eu-central-1`), Observabilité & Lancement
- **Objectif :** Déploiement reproductible Terraform + Cloudflare + monitoring 24/7.
- **Livrables :** Modules Terraform (`VPC`, `RDS Multi-AZ`, `Redis TLS`, `S3 Vault/WORM`, `KMS`, `R2`), pipeline média FFmpeg/R2, alertes OpenTelemetry / Prometheus / Sentry (sans fuite PHI dans les logs/traces !).
- **Definition of Done (DoD) :**
  - Déploiement complet reproductible via `terraform apply` en environnement staging puis production.
  - RPO ≤ `5 min`, RTO ≤ `30 min` testés par exercice de restauration backup.
  - Vérification qu'aucun log ni trace Sentry ne contient de PII/PHI en clair.

---

## 3. Arbitrages Soumis à Validation Avant Phase 2

1. **Tokens Couleurs Officiels vs Brief :** Confirmer l'adoption des codes exacts de `SYC-Essentials/03 Brand Guide/Website Colors.css` (`#F3ECE1`, `#1D3B2F`, `#C4693F`) au lieu des valeurs approximatives (`#F5F0E6`, `#153226`, `#D98555`).
2. **Backend `Fastify + Drizzle ORM` vs `NestJS + Prisma` :** Confirmer `Fastify + Drizzle` pour l'intégration native et sans friction de `PostgreSQL RLS (SET LOCAL)`.
3. **Hébergement Dual Storage (`AWS S3 eu-central-1` Médical + `Cloudflare R2` Marketing) :** Confirmer ce découplage physique pour la conformité RGPD Art. 9 et le coût nul d'egress vidéo.
4. **Identité de Marque / Légal (`START HERE.txt`) :** Prendre note de la mention *"Trademark clearance is not established"* avant l'achat définitif des domaines/dépôt de marque.
