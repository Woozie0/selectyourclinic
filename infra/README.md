# Infrastructure & Compliance-as-Code

- `docker/` : Environnement local isolé (PostgreSQL 16, Redis 7, MinIO S3-compat + ClamAV).
- `terraform/` : Provisioning production EU (`eu-central-1` Frankfurt) — VPC 3-tiers, RDS PostgreSQL, ElastiCache Redis, S3 Medical Vault (SSE-KMS + Object Lock), Cloudflare R2 marketing bucket.
- `cloudflare/` : Règles WAF, TLS 1.3 strict, rate limiting edge et politiques DNS/CSP.
