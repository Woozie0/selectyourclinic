# 03 — Modèle de Domaine, Données (Draft) & Isolation Multi-Tenant

Ce document formalise le modèle conceptuel des données de **SelectYourClinic** et les mécanismes garantissant l'étanchéité absolue entre cliniques concurrentes (**PostgreSQL Row-Level Security**).

---

## 1. Diagramme Entité-Relation Conceptuel (ERD)

```mermaid
erDiagram
    USERS ||--o{ USER_ROLES : has
    USERS ||--o{ REFRESH_SESSIONS : owns
    USERS ||--o| MFA_CREDENTIALS : secures
    USERS ||--o| PATIENT_PROFILES : "is (if PATIENT)"
    USERS ||--o| PATIENT_GUIDE_PROFILES : "is (if PATIENT_GUIDE)"
    USERS ||--o{ CLINIC_MEMBERS : "works at"

    PATIENT_PROFILES ||--o{ QUALIFICATION_SUBMISSIONS : submits
    QUESTIONNAIRE_VERSIONS ||--o{ QUALIFICATION_SUBMISSIONS : structures
    PATIENT_PROFILES ||--o{ MEDICAL_DOCUMENTS : uploads
    PATIENT_PROFILES ||--o{ MATCH_RUNS : triggers
    PATIENT_PROFILES ||--o{ GUIDE_ASSIGNMENTS : receives

    CLINICS ||--o{ CLINIC_VERIFICATIONS : undergoes
    CLINICS ||--o{ CLINIC_MEMBERS : employs
    CLINICS ||--o{ CLINIC_TREATMENT_OFFERINGS : publishes
    CLINICS ||--o{ MEDICAL_PRACTITIONERS : lists
    CLINICS ||--o{ CLINIC_SUBSCRIPTIONS : subscribes
    CLINICS ||--o{ CREDIT_LEDGER : tracks
    CLINICS ||--o{ VISIBILITY_BOOSTS : purchases
    CLINICS ||--o{ B2B_INVOICES : billed_for

    SPECIALTIES ||--o{ TREATMENTS : groups
    TREATMENTS ||--o{ CLINIC_TREATMENT_OFFERINGS : priced_in
    CLINIC_SUBSCRIPTIONS }o--|| SUBSCRIPTION_PLANS : follows

    MATCH_RUNS ||--o{ MATCH_CANDIDATES : produces
    CLINICS ||--o{ MATCH_CANDIDATES : evaluated_in
    MATCH_CANDIDATES ||--o| CLINIC_SHARE_CONSENTS : gated_by
    MATCH_CANDIDATES ||--o{ TREATMENT_OFFERS : receives
    MATCH_CANDIDATES ||--o{ CONVERSATIONS : opens

    PATIENT_GUIDE_PROFILES ||--o{ GUIDE_ASSIGNMENTS : handles
    GUIDE_ASSIGNMENTS ||--o{ GUIDE_INTERACTION_LOGS : records
    CONVERSATIONS ||--o{ MESSAGES : contains

    USERS ||--o{ SECURITY_AUDIT_LOGS : actor_in

    USERS {
        uuid id PK
        bytea email_encrypted
        varchar email_blind_idx UK
        varchar password_hash_argon2id
        varchar status
        timestamptz created_at
    }

    USER_ROLES {
        uuid id PK
        uuid user_id FK
        varchar role "PATIENT|CLINIC_ADMIN|CLINIC_STAFF|PATIENT_GUIDE|PLATFORM_ADMIN"
    }

    PATIENT_PROFILES {
        uuid id PK
        uuid user_id FK
        bytea encrypted_dek "KMS wrapped DEK"
        bytea full_name_enc
        bytea phone_enc
        varchar phone_blind_idx
        varchar preferred_locale
        timestamptz deleted_at
    }

    QUESTIONNAIRE_VERSIONS {
        uuid id PK
        int version_number UK
        jsonb steps_schema "4 steps incl. I am not sure"
        boolean is_active
    }

    QUALIFICATION_SUBMISSIONS {
        uuid id PK
        uuid patient_id FK
        uuid questionnaire_version_id FK
        jsonb answers_payload
        varchar primary_intent
        boolean needs_triage
        timestamptz submitted_at
    }

    CLINICS {
        uuid id PK
        varchar slug UK
        varchar legal_name
        varchar display_name
        varchar country_code
        varchar city_district
        varchar verification_status "PENDING|VERIFIED|SUSPENDED"
        varchar[] languages_spoken
    }

    CLINIC_TREATMENT_OFFERINGS {
        uuid id PK
        uuid clinic_id FK
        uuid treatment_id FK
        int indicative_price_min_cents
        int indicative_price_max_cents
        char currency_code "EUR|GBP|USD"
        int estimated_stay_days
        int estimated_visits_count
        text aftercare_protocol
        boolean is_active
    }

    MATCH_RUNS {
        uuid id PK
        uuid patient_id FK
        uuid submission_id FK
        varchar algorithm_version
        timestamptz created_at
    }

    MATCH_CANDIDATES {
        uuid id PK
        uuid match_run_id FK
        uuid clinic_id FK
        numeric suitability_score "0.000 - 1.000 pure clinical fit"
        boolean boost_applied
        jsonb fit_explanation "Why it fits structured reasons"
        varchar state "DISCOVERED|SAVED|PASSED|MATCHED|OFFER_SENT|CONSULTATION_BOOKED"
        int rank_position
    }

    CLINIC_SHARE_CONSENTS {
        uuid id PK
        uuid match_candidate_id FK
        uuid patient_id FK
        uuid clinic_id FK
        uuid[] shared_document_ids
        boolean kvkk_cross_border_accepted
        timestamptz granted_at
        timestamptz revoked_at
    }

    CREDIT_LEDGER {
        uuid id PK
        uuid clinic_id FK
        int delta_credits
        int balance_after
        varchar reason "SUBSCRIPTION_GRANT|PACK_PURCHASE|LEAD_UNLOCK|REFUND"
        uuid reference_id
        timestamptz created_at
    }

    SECURITY_AUDIT_LOGS {
        uuid id PK
        uuid actor_user_id FK
        varchar actor_role
        uuid actor_clinic_id
        varchar action
        varchar resource_type
        uuid resource_id
        varchar prev_hash
        varchar entry_hash
        timestamptz created_at
    }
```

---

## 2. Cycle de Vie du Matching & Règles d'Éthique Produit

### 2.1 Machine à États d'un Candidat (`match_candidates.state`)

```mermaid
stateDiagram-v2
    [*] --> DISCOVERED : Moteur de matching genere le classement explicable
    DISCOVERED --> SAVED : Patient met en favori pour comparer
    DISCOVERED --> PASSED : Patient ecarte la clinique
    SAVED --> PASSED : Patient ecarte apres comparaison
    PASSED --> SAVED : Patient reconsidere depuis archives

    DISCOVERED --> MATCHED : Patient demande mise en relation + Consentement opt-in
    SAVED --> MATCHED : Patient demande mise en relation + Consentement opt-in

    MATCHED --> OFFER_SENT : Clinique (apres debit credit) confirme prix indicatif/final et plan
    OFFER_SENT --> CONSULTATION_BOOKED : Patient accepte creneau teleconsultation ou sejour
```

### 2.2 Invariants Métier du Moteur de Matching (Anti-Pay-to-Play)

1. **Éligibilité clinique préalable (`Hard Filter`) :** Une clinique n'entre dans `MATCH_CANDIDATES` que si :
   - `verification_status = 'VERIFIED'` ;
   - elle dispose d'un `clinic_treatment_offering` actif pour le besoin identifié (ou est habilitée pour le triage *"Je ne sais pas encore"*) ;
   - elle parle au moins une langue compatible avec `patient_profiles.preferred_locale` (ou un `PATIENT_GUIDE` bilingue assure l'interface).
2. **Séparation stricte Pertinence vs Monétisation :**
   - `suitability_score` (`0.000` – `1.000`) est calculé uniquement à partir des critères médicaux, du protocole de suivi post-opératoire (`aftercare_protocol`), de la disponibilité des praticiens et de la compatibilité budgétaire/durée de séjour.
   - Les abonnements (`Verified`, `Growth`, `Priority`) et `VISIBILITY_BOOSTS` ne peuvent **jamais** :
     - contourner un filtre d'éligibilité clinique ;
     - promouvoir une clinique dont `suitability_score < 0.70` au rang de *"Best fit for your answers"* ;
     - masquer les prix indicatifs, le nombre de visites ou la durée de séjour.
   - Lorsque deux cliniques ont un score clinique équivalent (ex. écart `< 0.04` dans la bande haute), le tier B2B ou le boost peut départager l'ordre d'affichage, avec `boost_applied = true` tracé dans `match_explanations`.
3. **Explicabilité systématique (`fit_explanation`) :** Chaque carte de match embarque un tableau JSON structuré de 2 à 4 raisons factuelles lisibles par le patient (ex. *« Implantologist on staff »*, *« Remote aftercare in Germany »*, *« 5-day single-trip protocol »*).

---

## 3. Règles d'Isolation Multi-Tenant (PostgreSQL RLS + Garde-Fous Applicatifs)

Une clinique ne doit **en aucun cas** voir les leads, tarifs internes, offres, factures ou patients d'une autre clinique.

### 3.1 Architecture PostgreSQL Row-Level Security (RLS)

1. **Rôle DB dédié non-superuser :** L'API applicative se connecte avec le rôle `syc_app` (qui ne possède **jamais** `SUPERUSER` ni `BYPASSRLS`). Seul le rôle de migration CI/CD possède le schéma.
2. **Enveloppement transactionnel obligatoire (`withActorContext`) :** Chaque requête HTTP authentifiée ouvre une transaction Drizzle et injecte le contexte vérifié issu du JWT :
   ```sql
   SET LOCAL app.actor_id = '<user_uuid>';
   SET LOCAL app.actor_role = '<CLINIC_ADMIN|CLINIC_STAFF|PATIENT|PATIENT_GUIDE|PLATFORM_ADMIN>';
   SET LOCAL app.clinic_id = '<clinic_uuid_or_empty>';
   ```
   L'usage de `SET LOCAL` garantit que les variables de session sont automatiquement nettoyées à la fin de la transaction (zéro fuite sur le pool de connexions `PgBouncer` / `pg`).
3. **`FORCE ROW LEVEL SECURITY` sur toutes les tables sensibles :**
   - **Tables strictement liées à `clinic_id`** (`clinic_members`, `clinic_treatment_offerings`, `clinic_subscriptions`, `credit_ledger`, `visibility_boosts`, `b2b_invoices`, `treatment_offers`) :
     - Politique clinique : `clinic_id = NULLIF(current_setting('app.clinic_id', true), '')::uuid`.
   - **Table `match_candidates` :**
     - Un `PATIENT` ne voit que les candidats issus de ses propres `match_runs`.
     - Une `CLINIC_*` ne voit une ligne `match_candidates` **que si** `clinic_id = app.clinic_id` **ET** `state IN ('MATCHED', 'OFFER_SENT', 'CONSULTATION_BOOKED')`. Elle ne voit **jamais** les autres cliniques présentes dans le même `match_run_id`, ni les patients qui l'ont `DISCOVERED`/`SAVED`/`PASSED` sans consentir au match !
   - **Table `medical_documents` :**
     - Accès `CLINIC_*` autorisé **uniquement** via jointure vérifiant `EXISTS (SELECT 1 FROM clinic_share_consents c WHERE c.clinic_id = app.clinic_id AND c.revoked_at IS NULL AND medical_documents.id = ANY(c.shared_document_ids))`.
   - **Table `guide_assignments` & `guide_interaction_logs` :**
     - Un `PATIENT_GUIDE` ne voit que les assignations où `guide_user_id = app.actor_id`.

### 3.2 Garde-Fous Applicatifs Complémentaires

- **DTO Projections explicites :** Aucune route API ne sérialise un modèle ORM brut ; chaque réponse passe par un schéma **Zod** de sortie filtrant les champs autorisés par rôle.
- **Tests d'isolation automatisés (CI obligatoire) :** Suite de tests d'intégration créant deux tenants `Clinic A` et `Clinic B` et tentant systématiquement des lectures/écritures croisées sur chaque endpoint (attendu : `403`/`404` et `0` ligne retournée au niveau SQL).
