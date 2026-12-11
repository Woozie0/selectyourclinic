# SelectYourClinic

Plateforme marketplace B2B2C de mise en relation médicale internationale (soins dentaires et médicaux vérifiés), structurée en monorepo TypeScript avec isolation multi-tenant PostgreSQL RLS et conformité données de santé (RGPD Art. 9 / KVKK).

## Statut : Phase 1 — Architecture & Spécifications (En cours de validation)

Les livrables d'architecture sont situés dans [`docs/architecture/`](./docs/architecture/) :

- [00 — Audit des Médias & Assets](./docs/architecture/00-asset-and-media-audit.md)
- [01 — Architecture Système & Réseau](./docs/architecture/01-system-and-network-architecture.md)
- [02 — Blueprint Sécurité & Conformité](./docs/architecture/02-security-and-compliance-blueprint.md)
- [03 — Modèle de Domaine & Données (Draft)](./docs/architecture/03-domain-and-data-model-draft.md)
- [04 — Spécification Design System (Charte Officielle)](./docs/architecture/04-design-system-spec-from-brand.md)
- [05 — Roadmap d'Implémentation & DoD](./docs/architecture/05-implementation-roadmap.md)

## Structure du Monorepo

```text
.
├── apps/
│   ├── api/                 # API Fastify modulaire, moteur de matching, billing & workers
│   └── web/                 # Application Next.js (initialisation UI prévue en Phase 4+)
├── packages/
│   └── shared-types/        # Contrats Zod, DTOs, rôles RBAC et types de domaine partagés
├── infra/                   # IaC Terraform, Docker Compose dev isolé, règles Cloudflare WAF
├── docs/
│   └── architecture/        # Documentation d'architecture et ADRs (Phase 1)
└── SYC-Essentials/          # Assets de marque sources (logos, icônes, brand guide, vidéos)
```
