#!/usr/bin/env bash
# Runs once, as superuser, on an empty volume. Mirrors Neon, where the project owner role
# owns the database and the tables; app_runtime is created later by bootstrap-roles.ts.
set -euo pipefail

psql -v ON_ERROR_STOP=1 -v owner_password="$APP_OWNER_PASSWORD" --username "$POSTGRES_USER" --dbname postgres <<'SQL'
CREATE ROLE app_owner LOGIN CREATEROLE PASSWORD :'owner_password';
CREATE DATABASE control_interno OWNER app_owner;
SQL

# pgvector is not a trusted extension, so a non-superuser owner cannot create it.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname control_interno \
  -c 'CREATE EXTENSION IF NOT EXISTS vector;'
