# 01 — Architecture Système, Topologie Réseau & ADRs

Ce document définit l'architecture cible de **SelectYourClinic** pour opérer en production en tant que marketplace médicale B2B2C multi-tenant conforme aux exigences européennes (**RGPD Art. 9**) et turques (**KVKK**).

---

## 1. Topologie Réseau & Segmentation par Zones de Confiance

L'infrastructure repose sur une architecture **Zero-Trust à 3 zones isolées** déployée en région UE (`eu-central-1`, Francfort) pour garantir la résidence européenne des données de santé. Aucune base de données ni aucun worker n'est exposé sur Internet.

```mermaid
flowchart TB
    subgraph Internet["Internet Public (Patients / Cliniques / Patient Guides)"]
        USR_PAT["Navigateur / Mobile Patient"]
        USR_CLN["Portail Clinique B2B (2FA TOTP)"]
        USR_GUIDE["Console Patient Guide (2FA TOTP)"]
    end

    subgraph Edge["Zone 0 — Edge, DNS & Protection Périmétrique (Cloudflare)"]
        CF_DNS["Cloudflare DNSSEC"]
        CF_WAF["Cloudflare WAF + DDoS L3/L4/L7 + Bot Fight"]
        CF_CDN["CDN Cookieless (media.selectyourclinic.com)"]
        R2_PUB[("Cloudflare R2 — Bucket Public Marketing")]
    end

    subgraph DMZ["Zone 1 — DMZ Applicative / Reverse Proxy (VPC Public Subnet)"]
        ALB["Application Load Balancer (TLS 1.3 Strict + mTLS Cloudflare Origin)"]
        WEB_BFF["Next.js App Router (SSR / RSC / CSP Strict)"]
    end

    subgraph AppZone["Zone 2 — Zone Applicative Privée (VPC Private Subnet, No Public IP)"]
        API["Fastify Modular Monolith API (RBAC + RLS Context)"]
        WS["Gateway Temps Reel (SSE / WebSocket over Redis Adapter)"]
        WORKER["BullMQ Async Workers (Matching, Webhooks, Notifications)"]
        AV["Scanner Antivirus ClamAV + Worker Strip EXIF"]
    end

    subgraph DataZone["Zone 3 — Zone Données Isolée (VPC Isolated Subnet, Zero Egress)"]
        PG_PRIM[("PostgreSQL 16 Primary + Row-Level Security")]
        PG_READ[("PostgreSQL 16 Read Replica (Analytics / Recherche)")]
        REDIS[("Redis 7 TLS + ACL (Rate Limit, Sessions, BullMQ)")]
    end

    subgraph Vault["Stockage Sécurisé & KMS (VPC Gateway Endpoint Privé)"]
        KMS["AWS KMS (CMK Chiffrement Enveloppe DEK)"]
        S3_QUAR[("S3 Quarantine Bucket (Upload Pre-Signe 15MB max)")]
        S3_MED[("S3 Medical Vault (SSE-KMS, Zero Public Access)")]
        S3_WORM[("S3 Audit Archive (Object Lock WORM)")]
    end

    subgraph External["Intégrations Externes (Egress NAT Proxy Filtré)"]
        STRIPE["Stripe Billing & Connect Webhooks"]
        WA["WhatsApp Business Cloud API"]
        TEL["Twilio / SIP Telephony Bridge"]
        EMAIL["Resend / Postmark (Transactionnel EU)"]
    end

    USR_PAT --> CF_DNS
    USR_CLN --> CF_DNS
    USR_GUIDE --> CF_DNS
    CF_DNS --> CF_WAF
    CF_WAF -->|"Static / Videos / Logos"| CF_CDN
    CF_CDN --> R2_PUB
    CF_WAF -->|"TLS 1.3 Origin Pull"| ALB
    ALB --> WEB_BFF
    ALB -->|"/api/v1/*"| API
    ALB -->|"/realtime/*"| WS
    WEB_BFF -->|"Internal VPC"| API

    API --> PG_PRIM
    API --> REDIS
    API --> KMS
    WS --> REDIS
    WORKER --> PG_PRIM
    WORKER --> PG_READ
    WORKER --> REDIS
    WORKER --> AV
    PG_PRIM --> PG_READ

    API -->|"Pre-signed PUT (60s)"| S3_QUAR
    WORKER -->|"Scan + Strip EXIF + KMS Encrypt"| S3_QUAR
    WORKER -->|"Clean Artifact"| S3_MED
    API -->|"Pre-signed GET (60s, Apres Consentement)"| S3_MED
    API -->|"Batch Immutable Logs"| S3_WORM

    WORKER --> STRIPE
    STRIPE -->|"Webhook HTTPS + Signature"| ALB
    WORKER --> WA
    WA -->|"Webhook HTTPS + HMAC"| ALB
    WORKER --> TEL
    WORKER --> EMAIL
```

### 1.1 Règles Réseau & Transport Strictes

| Frontière | Protocole & Chiffrement | Contrôle d'accès |
| :--- | :--- | :--- |
| **Client → Cloudflare Edge** | **TLS 1.3 uniquement** (TLS 1.0/1.1/1.2 désactivés pour l'API et les portails ; HSTS `max-age=63072000; includeSubDomains; preload`). | WAF OWASP Core Rule Set, géofencing adaptatif sur `/admin`, blocage des requêtes sans SNI valide. |
| **Cloudflare → ALB (Origin)** | **Authenticated Origin Pulls (mTLS)** + liste blanche stricte des plages IP Cloudflare sur le Security Group ALB. | Aucun trafic HTTP direct vers l'IP d'origine n'est routé. |
| **Zone 1 (DMZ) → Zone 2 (App)** | HTTP/2 ou gRPC/JSON interne sur VPC privé. | Security Groups restreignant l'accès au port applicatif uniquement depuis l'ALB et `WEB_BFF`. |
| **Zone 2 (App) → Zone 3 (Données)** | **TLS obligatoire** vers PostgreSQL (`sslmode=verify-full`) et Redis (`rediss://` + Redis ACLs). | La Zone 3 n'a **aucune route Internet Gateway ni NAT Gateway** ; elle n'accepte que les SG de `API`, `WS` et `WORKER`. |
| **Zone 2 → S3 / KMS** | **AWS PrivateLink / VPC Gateway Endpoints**. | Le trafic vers les radios et documents médicaux ne quitte jamais le backbone privé AWS. |

---

## 2. Choix de Stack Technique & Architecture Decision Records (ADRs)

Le choix architectural privilégie un **monolithe modulaire TypeScript fortement typé** adossé à des workers asynchrones dédiés, plutôt que des microservices prématurés qui multiplieraient la surface d'attaque et la latence réseau.

### ADR-01 : Monorepo TypeScript (`pnpm` + `Turborepo`)
- **Décision :** Centraliser `@syc/api`, `@syc/web` et `@syc/shared-types` dans un monorepo `pnpm` orchestré par `Turborepo`.
- **Compromis :**
  - *Avantages :* Partage natif des schémas **Zod** entre validation client, DTOs API et contrat OpenAPI ; atomicité des PRs modifiant un critère de qualification et son affichage.
  - *Coûts :* Discipline requise sur les frontières de dépendances (`web` ne doit jamais importer les modules DB/KMS de `api`, garanti par `tsconfig` et ESLint boundaries).

### ADR-02 : Frontend `Next.js` (App Router, SSR/RSC) vs SPA Vite
- **Décision :** **Next.js (App Router)** déployé en mode standalone derrière Cloudflare, avec un unique portail unifié segmenté par routes (`/`, `/quiz`, `/matches`, `/clinic/*`, `/guide/*`, `/admin/*`).
- **Justification :**
  - **Acquisition organique (SEO) :** Les pages publiques de découverte des traitements et profils vérifiés de cliniques nécessitent un rendu SSR/ISR rapide et indexable.
  - **Sécurité BFF :** Next.js facilite le maintien de **headers de sécurité stricts** (CSP avec nonces dynamiques, `X-Frame-Options: DENY`) et évite le stockage de tokens sensibles côté client en s'appuyant sur des cookies `HttpOnly; SameSite=Strict` gérés par l'API.
  - *Alternative écartée :* React/Vite SPA pure — pénalise le SEO médical et impose un serveur statique séparé sans capacité de nonce CSP dynamique par requête.

### ADR-03 : Backend `Fastify` (Monolithe Modulaire) + `Drizzle ORM` vs `NestJS` + `Prisma`
- **Décision :** **Fastify v5** structuré en modules de domaine stricts (`auth`, `qualification`, `clinics`, `matching`, `vault`, `billing`, `guides`, `audit`) + **Drizzle ORM** + validation **Zod**.
- **Justification (compromis critique pour la sécurité) :**
  - **Compatibilité PostgreSQL RLS :** L'isolation multi-tenant repose sur `SET LOCAL app.clinic_id = '...'` au sein de chaque transaction SQL. **Drizzle ORM** permet d'encapsuler chaque requête dans un helper transactionnel `withTenantContext(actor, fn)` avec SQL natif prévisible et zéro surcharge. À l'inverse, Prisma gère difficilement le `SET LOCAL` sur ses pools internes sans wrappers complexes.
  - **Performance & DX :** Fastify offre une validation JSON Schema/Zod native (sérialisation 2–3× plus rapide qu'Express), une génération OpenAPI 3.1 automatique et un footprint mémoire faible pour des conteneurs agiles.
  - *Alternative écartée :* NestJS + Prisma — plus verbeux et friction connue avec les transactions RLS par requête.

### ADR-04 : Persistance `PostgreSQL 16` + `Redis 7`
- **Décision :** **PostgreSQL 16** comme source unique de vérité relationnelle et transactionnelle + **Redis 7** pour l'état éphémère et les files d'attente (**BullMQ**).
- **Justification :**
  - PostgreSQL 16 fournit **Row-Level Security (RLS)** natif, colonnes `JSONB` indexées (GIN) pour les réponses versionnées des questionnaires, et transactions `SERIALIZABLE` / `SELECT FOR UPDATE` indispensables pour le grand livre des crédits B2B (empêchant toute dépense en double).
  - Redis est cloisonné par préfixes et ACLs : 1) Rate limiting distribué (sliding window), 2) Révocation / blacklist courte durée des `jti` et suivi de famille de refresh tokens, 3) File BullMQ pour les tâches lourdes (scan antivirus, EXIF strip, relances webhooks).

### ADR-05 : Stockage Objet Hybride (`AWS S3 eu-central-1` + `Cloudflare R2`)
- **Décision :**
  - **Coffre Médical Privé :** **AWS S3 (`eu-central-1`)** avec chiffrement SSE-KMS (CMK gérée), `Block Public Access` activé au niveau compte, et **S3 Object Lock (WORM)** pour l'archivage des journaux d'audit.
  - **Médias Marketing Publics :** **Cloudflare R2** derrière le CDN Cloudflare.
- **Compromis :** Séparer physiquement les fournisseurs/buckets rend **structurellement impossible** qu'une erreur de configuration de règle CDN ou de bucket policy publique expose une radiographie patient. R2 annule par ailleurs les coûts d'egress sur les vidéos marketing.

---

## 3. Stratégie Temps Réel & Intégrations Externes

### 3.1 Messagerie Sécurisée & Notifications Match (Temps Réel)
- **Canal Web :** **Server-Sent Events (SSE)** pour les notifications unidirectionnelles (statut d'upload antivirus terminé, nouveau match prêt, offre clinique reçue) + **WebSocket (`/realtime`)** authentifié par ticket éphémère (token one-time 30s obtenu via l'API) pour le chat Patient ↔ Patient Guide et Patient ↔ Clinique.
- **Scalabilité horizontale :** État de présence et pub/sub distribués via **Redis Adapter**, permettant à plusieurs instances API/WS de diffuser les messages sans session sticky fragile.
- **Règle de confidentialité temps réel :** Les événements poussés en push/WebSocket ne contiennent **jamais** de données médicales brutes (ni lien direct vers une radio), uniquement un identifiant d'événement (`notification.new_message`) déclenchant un fetch authentifié.

### 3.2 Paiement B2B (Stripe + Webhooks Idempotents)
- **Modèle B2B supporté :** Abonnements récurrents (*Verified*, *Growth*, *Priority*) via **Stripe Billing**, achat de packs de crédits de mise en relation et boosts de visibilité via **Stripe Checkout / PaymentIntents**, et gestion autonome des cartes/factures via **Stripe Customer Portal**.
- **Pipeline Webhook Idempotent :**
  1. Vérification cryptographique stricte de l'en-tête `Stripe-Signature` sur le **raw body** avant tout parsing JSON.
  2. Insertion atomique de `stripe_event_id` dans la table `stripe_webhook_events` (`UNIQUE constraint`). Si l'événement existe déjà (`23505`), retour immédiat `200 OK` sans retraitement.
  3. Exécution transactionnelle : mise à jour de `clinic_subscriptions` et écriture d'une ligne immuable `+credits` dans `credit_ledger` (jamais d'update direct d'un compteur entier sans trace comptable).
  4. Job nocturne de réconciliation Stripe API ↔ PostgreSQL pour détecter tout webhook manqué.

### 3.3 Pont WhatsApp Business API & Téléphonie (Patient Guides)
Les maquettes vidéo confirment que le **Patient Guide** humain multilingue (ex. *Elif · English · Deutsch*) propose deux actions directes : **Call a guide** et **WhatsApp**.

```mermaid
sequenceDiagram
    autonumber
    participant P as Patient (WhatsApp / Tel)
    participant WA as WhatsApp Cloud API / Twilio
    participant API as SYC Webhook Ingress
    participant W as Worker Guide Bridge
    participant DB as PostgreSQL (Consent & Logs)
    participant G as Console Patient Guide

    P->>WA: Envoie message WhatsApp ou demande d'appel
    WA->>API: Webhook HTTPS (Signature X-Hub-Signature-256)
    API->>API: Valide signature HMAC + Rate limit
    API->>W: Enqueue job whatsapp.inbound
    W->>DB: Lookup patient via Blind Index telephone + vérifie opt-in WhatsApp
    W->>DB: Enregistre interaction (métadonnées uniquement si hors portail)
    W->>G: Notifie le Patient Guide assigné en temps réel
    G->>W: Répond depuis la console sécurisée
    W->>WA: Envoie message modèle approuvé (zéro donnée Art. 9 en clair)
    Note over P,G: Toute radio ou pièce médicale passe obligatoirement par un lien authentifié vers le Portail SYC
```

- **Règle d'or RGPD Art. 9 sur WhatsApp / Téléphonie :** WhatsApp (Meta) et la téléphonie PSTN ne sont pas des coffres certifiés données de santé UE.
  - Les messages WhatsApp sortants servent uniquement à la **coordination logistique et relationnelle** (*"Votre guide Elif est disponible"*, *"Une clinique a répondu à votre demande — consultez l'offre sur votre espace sécurisé"*).
  - Les fichiers médicaux envoyés par erreur par un patient sur WhatsApp déclenchent un message automatique demandant le dépôt sur le portail sécurisé et ne sont pas conservés sur des serveurs tiers après ingestion ou rejet.
  - L'option **Call a guide** utilise un pont **Twilio Voice / SIP avec masquage de numéro (Number Masking)** : le patient et le guide sont mis en relation sans exposer le numéro personnel du guide, avec journalisation des métadonnées d'appel (`duration`, `timestamp`, `guide_id`, `patient_id`) soumise au consentement préalable.
