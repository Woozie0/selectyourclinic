#!/bin/sh
set -e

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
  -- 1. Role de migration (proprietaire du schema, uniquement pour Drizzle migrations)
  DO \$\$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'syc_migrator') THEN
      CREATE ROLE syc_migrator LOGIN PASSWORD '${SYC_MIGRATOR_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE;
    END IF;
  END
  \$\$;

  -- 2. Role applicatif strict (SANS SUPERUSER et SANS BYPASSRLS pour appliquer FORCE RLS)
  DO \$\$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'syc_app') THEN
      CREATE ROLE syc_app LOGIN PASSWORD '${SYC_APP_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;
    END IF;
  END
  \$\$;

  -- Schema public et creation du schema drizzle pour syc_migrator
  GRANT CONNECT, CREATE ON DATABASE "${POSTGRES_DB}" TO syc_migrator;
  GRANT CONNECT ON DATABASE "${POSTGRES_DB}" TO syc_app;
  ALTER SCHEMA public OWNER TO syc_migrator;
  GRANT USAGE, CREATE ON SCHEMA public TO syc_migrator;
  GRANT USAGE ON SCHEMA public TO syc_app;

  -- Permissions par defaut pour les tables/sequences/fonctions creees par syc_migrator
  ALTER DEFAULT PRIVILEGES FOR ROLE syc_migrator IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO syc_app;
  ALTER DEFAULT PRIVILEGES FOR ROLE syc_migrator IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO syc_app;
  ALTER DEFAULT PRIVILEGES FOR ROLE syc_migrator IN SCHEMA public
    GRANT EXECUTE ON FUNCTIONS TO syc_app;
EOSQL
