# `@syc/api` — Backend API & Workers

Ce package accueillera à partir des Phases 2–3 :
- Le schéma Drizzle ORM + migrations PostgreSQL 16 (avec politiques RLS multi-tenant).
- Le monolithe modulaire Fastify (Auth/MFA, Qualification, Matching Engine, Medical Vault, Billing B2B, Patient Guide).
- Les workers BullMQ asynchrones (validation magic bytes, strip EXIF, scan ClamAV, webhooks Stripe/WhatsApp).
