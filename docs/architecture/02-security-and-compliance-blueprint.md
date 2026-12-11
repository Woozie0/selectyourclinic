# 02 — Blueprint Sécurité, Modèle de Menace & Conformité Santé

Ce blueprint couvre les contrôles de sécurité applicatifs, cryptographiques et réglementaires de **SelectYourClinic**, opérant sous double contrainte **RGPD Art. 9** (catégorie spéciale : données concernant la santé) et **KVKK (Loi turque n° 6698, Art. 6 & Art. 9 sur les transferts transfrontaliers)** lorsque les cliniques partenaires sont situées en Turquie.

---

## 1. Modèle de Menace STRIDE (10 Risques Spécifiques B2B2C Médical)

| # | Menace spécifique à la marketplace médicale | Catégorie STRIDE | Surface d'attaque | Contre-mesure technique exacte |
| :--- | :--- | :--- | :--- | :--- |
| **1** | **IDOR inter-tenants entre cliniques** : la Clinique A modifie un `match_id`, `patient_id` ou `offer_id` dans l'URL/payload pour lire les leads, offres ou tarifs internes de la Clinique B. | Information Disclosure / Tampering | API REST (`/clinics/*`, `/matches/*`, `/offers/*`) | **Double défense en profondeur :** 1) **PostgreSQL RLS** activée sur toutes les tables tenant (`SET LOCAL app.clinic_id` par transaction) ; 2) Garde-fou applicatif vérifiant `actor.clinicId === resource.clinicId` et UUIDv7 non séquentiels. |
| **2** | **Scraping / moissonnage de profils patients par une clinique concurrente** : création de comptes cliniques ou requêtes automatisées pour extraire des contacts patients gratuits. | Information Disclosure | Endpoints leads / recherche | Aucune donnée nominative ni coordonnée patient n'est visible avant **match explicite + consentement patient ciblé + débit de crédit vérifié**. Onboarding clinique soumis à validation KYB manuelle (`PLATFORM_ADMIN`) + quota journalier de leads par palier + rate-limiting Redis. |
| **3** | **Fuite de dossiers médicaux (radios / photos) via URL ou bucket mal configuré** : exposition publique ou indexation d'un lien S3 contenant une radiographie panoramique. | Information Disclosure | Stockage Objet / CDN | Bucket médical S3 **physiquement séparé** de R2 public, `BlockPublicAcls` verrouillé, zéro CDN, accès exclusif via **URL pré-signée S3 `GET` valide 60 secondes** émise uniquement après contrôle du consentement actif + écriture dans `security_audit_logs`. |
| **4** | **Injection de malware / XSS / polyglot via upload de radios ou photos** : envoi d'un SVG contenant du JS, d'un PDF piégé, ou d'un JPEG avec payload EXIF/SSRF. | Tampering / Elevation of Privilege | Upload pièces médicales | Upload direct vers **Bucket Quarantaine** uniquement. Types autorisés strictement limités à `image/jpeg`, `image/png`, `application/pdf` (SVG interdit). Pipeline worker : vérification **magic bytes**, ré-encodage raster via `sharp`/`libvips` (**suppression 100 % EXIF/GPS/XMP**), scan **ClamAV**, et service avec `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff`. |
| **5** | **Usurpation d'identité d'une clinique ou fausses accréditations** : un acteur frauduleux s'inscrit comme clinique vérifiée à Istanbul pour capter des leads/acomptes. | Spoofing | Onboarding B2B / Profils cliniques | Statut `VERIFIED` attribué exclusivement par `PLATFORM_ADMIN` après vérification documentaire (licence Ministère de la Santé turc / autorisation tourisme médical *Sağlık Turizmi Yetki Belgesi*, registre du commerce, domaine email vérifié). **2FA TOTP obligatoire** pour tout compte `CLINIC_*`. |
| **6** | **Fraude aux avis / manipulation de réputation** : faux avis déposés par des bots ou auto-notation par le personnel d'une clinique. | Repudiation / Tampering | Module avis & notation | Avis autorisé uniquement pour un `patient_id` ayant atteint l'état `CONSULTATION_BOOKED` ou `TREATMENT_COMPLETED` vérifié ; exclusion automatique si IP/appareil ou compte lié au tenant clinique ; modération signée et horodatée. |
| **7** | **Contournement du paywall B2B & race condition sur les crédits** : deux requêtes parallèles d'une clinique consomment le dernier crédit pour débloquer deux leads, ou rejeu de webhook Stripe. | Elevation of Privilege / Tampering | Billing / Credit Ledger | **Grand livre immuable (`credit_ledger`)** sans solde mutable non verrouillé : débit via transaction PostgreSQL avec `SELECT ... FOR UPDATE` sur le compte clinique + contrainte `CHECK (balance_after >= 0)`. Webhooks Stripe protégés par vérification `Stripe-Signature` + unicité `stripe_event_id`. |
| **8** | **Manipulation de l'algorithme de matching par les boosts payants** : un abonnement *Priority* ou boost force une clinique dentaire inadaptée (ex. sans chirurgien implanto) en *"Best fit"*. | Tampering (Intégrité métier) | Moteur de matching | Séparation architecturale entre `suitability_score` (calculé uniquement sur critères cliniques, langue, logistique, aftercare) et `visibility_boost` (appliqué uniquement comme tie-breaker / mise en avant **au sein du seuil d'éligibilité clinique `>= 0.70`**), avec badge transparent obligatoire et tests automatisés d'invariant anti-biais. |
| **9** | **Prise de contrôle de compte (Credential Stuffing / Brute-Force / Vol de session)** : attaque sur comptes `CLINIC_ADMIN`, `PATIENT_GUIDE` ou `PLATFORM_ADMIN` donnant accès à des dizaines de dossiers. | Spoofing / Elevation | `/auth/login`, `/auth/refresh`, `/auth/mfa` | Hachage **Argon2id** (`m=65536, t=3, p=1`), rate-limit Redis progressif par IP + identifiant, **2FA TOTP obligatoire** pour tous les rôles non-patient, tokens d'accès JWT `10 min` + **Refresh Token rotatif avec détection de réutilisation de famille** (révocation globale immédiate en cas de rejeu). |
| **10** | **Exfiltration interne par un Patient Guide ou Admin** : consultation ou téléchargement massif de dossiers patients hors périmètre d'assignation. | Information Disclosure / Repudiation | Console Guide / Back-office | Un `PATIENT_GUIDE` n'accède qu'aux dossiers dont `guide_assignments.guide_id = actor.id` et `status = ACTIVE`. Téléchargement groupé interdit ; toute vue de pièce médicale génère une entrée **audit immuable** ; alerte anomalie si `> 20` dossiers consultés en `15 min`. |

---

## 2. Authentification, Sessions & RBAC Strict (5 Rôles)

### 2.1 Matrice des Permissions RBAC

| Ressource / Action | `PATIENT` | `CLINIC_STAFF` | `CLINIC_ADMIN` | `PATIENT_GUIDE` | `PLATFORM_ADMIN` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Profil & Questionnaire patient** | CRUD (propre dossier) | Lecture partielle **si match + consentement actif** | Lecture partielle **si match + consentement actif** | Lecture **si assigné** | Support / Audit métadonnées (pas de PHI brut sans ticket) |
| **Pièces médicales (Vault S3)** | Upload, Lecture, Révocation consentement (propres fichiers) | Lecture URL 60s **uniquement si consentement explicite pour sa clinique** | Lecture URL 60s **uniquement si consentement explicite pour sa clinique** | Lecture métadonnées (statut scan) ; lecture fichier **si opt-in support patient** | Interdit par défaut (accès break-glass journalisé uniquement) |
| **Catalogue Clinique & Tarifs indicatifs** | Lecture (cliniques vérifiées) | Lecture (propre clinique) | CRUD (propre clinique) | Lecture | Validation / Suspension |
| **Offres de traitement & Messagerie** | Lecture & Réponse (ses matchs) | Création/Envoi offre & Réponse (sa clinique) | CRUD complet (sa clinique) | Coordination Patient ↔ Clinique | Lecture modération sur signalement |
| **Abonnement B2B, Crédits & Factures** | Aucun | Aucun | Lecture + Paiement Stripe + Achat crédits | Aucun | Audit / Ajustement manuel (motif obligatoire) |
| **Gestion équipe clinique (Staff)** | Aucun | Aucun | Invite / Révoque `CLINIC_STAFF` (sa clinique) | Aucun | Suspension compte |
| **Vérification KYB & Accréditations** | Lecture badge | Lecture | Soumission documents | Lecture | Approbation / Rejet |
| **Journaux d'audit sécurité** | Lecture de son propre historique d'accès | Aucun | Lecture logs de sa clinique uniquement | Aucun | Lecture globale (export signé, jamais modification/suppression) |

### 2.2 Cycle de Vie des Tokens, Cookies & 2FA TOTP

```mermaid
sequenceDiagram
    autonumber
    participant C as Client Web (Next.js)
    participant API as Fastify Auth Service
    participant R as Redis (RateLimit & Family)
    participant DB as PostgreSQL (Users & MFA)

    C->>API: POST /api/v1/auth/login (email, password)
    API->>R: Vérifie rate-limit IP + email hash
    API->>DB: Vérifie Argon2id hash
    alt Rôle CLINIC_*, PATIENT_GUIDE ou PLATFORM_ADMIN
        API-->>C: 200 { mfaRequired: true, mfaChallengeToken (TTL 3min) }
        C->>API: POST /api/v1/auth/mfa/verify (totpCode)
        API->>DB: Vérifie TOTP RFC 6238 (secret KMS déchiffré en RAM)
    end
    API->>DB: Crée session (family_id, refresh_hash SHA-256)
    API-->>C: Set-Cookie: __Host-syc_refresh=<opaque_256b>; HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth<br/>Body: { accessToken (JWT EdDSA 10min) }

    Note over C,API: Rotation & Détection de Vol de Refresh Token
    C->>API: POST /api/v1/auth/refresh (Cookie __Host-syc_refresh)
    API->>DB: Lookup refresh_hash
    alt Token déjà utilisé (used_at != null) -> VOL DÉTECTÉ
        API->>DB: Révoque TOUTE la famille (family_id)
        API->>R: Blacklist jti actifs + Alerte sécurité
        API-->>C: 401 Session Compromised
    else Token valide
        API->>DB: Marque ancien token used_at=now(), émet nouveau refresh_hash dans même family_id
        API-->>C: Nouveau Cookie __Host-syc_refresh + Nouveau Access JWT 10min
    end
```

- **Exigences cryptographiques :**
  - **Access Token :** JWT signé en **EdDSA (Ed25519)** ou **RS256** (rotation de clés via JWKS interne), durée de vie stricte **10 minutes**, conservé uniquement en **mémoire JS** côté client (jamais dans `localStorage` ou `sessionStorage` pour neutraliser l'exfiltration XSS).
  - **Refresh Token :** Jeton opaque `256 bits` CSPRNG (jamais de JWT), stocké sous forme de hash **SHA-256** en base, transmis exclusivement via cookie `__Host-syc_refresh` (`HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth`).
  - **2FA (TOTP) :** Obligatoire dès l'enrôlement pour `CLINIC_ADMIN`, `CLINIC_STAFF`, `PATIENT_GUIDE`, `PLATFORM_ADMIN` (codes de récupération 10× hachés Argon2id, secret TOTP chiffré par KMS). Step-up MFA exigé pour : modification IBAN/facturation, invitation d'un membre clinique, désactivation d'un consentement global ou action `PLATFORM_ADMIN`.
  - **Protection Brute-Force Redis :**
    - `/auth/login` : max `5` tentatives / `15 min` par couple `(IP, email_hmac)` + backoff exponentiel.
    - `/auth/mfa/verify` : max `5` essais par challenge puis invalidation du challenge et verrouillage temporaire `15 min` avec notification email.
    - Endpoints publics (`/quiz`, `/clinics`) : `60 req/min/IP` (sliding window Redis) pour prévenir le scraping.

---

## 3. Protection des Données Sensibles (PII, Santé & Uploads)

### 3.1 Chiffrement au Repos & Envelope Encryption (KMS)

1. **Chiffrement infrastructure :** Volumes PostgreSQL, Redis et buckets S3 chiffrés par défaut (AES-256 / SSE-KMS).
2. **Chiffrement applicatif par champ (Envelope Encryption) :**
   - Chaque `patient_profile` possède sa propre **Data Encryption Key (DEK)** AES-256-GCM générée via AWS KMS (`GenerateDataKey`), stockée sous forme chiffrée (`encrypted_dek`) par la clé maître **CMK KMS**.
   - Les attributs sensibles (`medical_notes`, `dental_history`, `medications_allergies`, `full_name`, `email`, `phone_e164`, `passport_country`) sont chiffrés en **AES-256-GCM** avec AAD (Additional Authenticated Data = `patient_id || column_name`) avant insertion SQL — empêchant tout déplacement de colonne chiffrée entre lignes.
   - **Blind Indexes :** Pour la recherche exacte lors du login ou du pont WhatsApp sans exposer le texte en clair, stockage d'un `email_blind_idx` et `phone_blind_idx` calculés par `HMAC-SHA256(pepper_kms, normalize(value))`.

### 3.2 Pipeline Sécurisé d'Upload de Pièces Médicales

```mermaid
sequenceDiagram
    autonumber
    participant P as Patient (Browser)
    participant API as Fastify Vault API
    participant S3Q as S3 Quarantine Bucket
    participant W as Worker Sanitizer + ClamAV
    participant KMS as AWS KMS
    participant S3V as S3 Medical Vault (Prive)
    participant AUD as Audit Log (WORM)

    P->>API: POST /vault/uploads/init (fileName, declaredMime, sizeBytes <= 15MB)
    API->>API: Vérifie rôle PATIENT + quota max fichiers
    API->>S3Q: Génère Pre-signed PUT (TTL 120s, Content-Length-Range, key=quarantine/uuid)
    API-->>P: { documentId, uploadUrl }
    P->>S3Q: PUT binaire direct (TLS 1.3)
    P->>API: POST /vault/uploads/:id/complete
    API->>W: Enqueue job vault.process_upload(documentId)

    W->>S3Q: Stream objet en conteneur isolé (no exec)
    W->>W: Vérifie Magic Bytes réels (JPEG FF D8 FF / PNG 89 50 4E 47 / PDF %PDF-)
    W->>W: Si image -> libvips/sharp strip EXIF/GPS/XMP + ré-encodage propre
    W->>W: Scan Antivirus ClamAV (signatures à jour)
    alt Fichier infecté ou magic bytes invalides
        W->>S3Q: Supprime objet quarantaine
        W->>AUD: Log SECURITY_MALICIOUS_UPLOAD_BLOCKED
    else Fichier sain
        W->>KMS: Récupère / déchiffre DEK du patient
        W->>S3V: PutObject chiffré SSE-KMS + chiffrement applicatif DEK
        W->>S3Q: Supprime objet quarantaine
        W->>AUD: Log DOCUMENT_READY (hash SHA-256 du fichier sain)
    end
```

### 3.3 Consentement Granulaire, KVKK & Droit à l'Oubli

- **Consentement ciblé par clinique (Opt-in explicite RGPD Art. 9.2.a & KVKK Art. 9) :**
  - Le simple fait de recevoir des recommandations (*"Best fit"*) **ne partage aucun dossier médical ni coordonnée** aux cliniques listées.
  - Lorsqu'un patient choisit de partager son dossier avec **Clinic Alder**, il signe un consentement explicite horodaté couvrant : 1) le traitement des données de santé, 2) le transfert international éventuel vers le pays de la clinique (ex. Turquie — **clause KVKK Art. 9** affichée clairement), et 3) la liste exacte des pièces (`medical_document_ids`) partagées à cette clinique uniquement.
  - **Révocation instantanée :** `POST /consents/:id/revoke` positionne `revoked_at = now()`, bloquant immédiatement toute génération future d'URL pré-signée pour cette clinique et notifiant son interface.
- **Droit à l'oubli (`GDPR Art. 17`) & Crypto-Shredding :**
  - À la demande d'effacement d'un patient : 1) suppression des fichiers dans `S3 Medical Vault`, 2) destruction des champs chiffrés et **effacement de la DEK patient (`encrypted_dek = NULL`)** rendant irrécupérable toute copie résiduelle dans les backups (**crypto-shredding**), 3) anonymisation des interactions.
  - *Exceptions légales préservées :* Les factures B2B des cliniques (`b2b_invoices` — aucune donnée patient nominative) et les journaux d'audit sécurité pseudonymisés (conservation `5–10 ans`) restent intègres dans l'archive WORM.
- **Journal d'Audit Immuable :**
  - Chaque lecture d'un dossier patient, chaque émission d'URL pré-signée de radiographie, chaque changement de rôle ou révocation de consentement écrit une ligne `INSERT`-only dans `security_audit_logs` (rôle PostgreSQL applicatif sans privilège `UPDATE`/`DELETE` sur cette table) avec chaînage cryptographique (`prev_hash`, `entry_hash`) et export périodique vers **S3 Object Lock (WORM)**.
