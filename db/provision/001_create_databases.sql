-- =====================================================================
-- Ameer Jewellery ERP - provision UAT and Production databases
-- Target: shared-databases / postgresql-database (PostgreSQL 17, Coolify)
--
-- Run with psql as the "postgres" superuser, connected to db "postgres".
-- Passwords are NOT stored here. Set them first in the same psql session:
--
--   \set uat_password  '...'
--   \set prod_password '...'
--
-- Safe to re-run: existing roles/databases are kept, passwords re-applied.
-- Each app login can only reach its own database - never karat-tracker's.
-- =====================================================================

\set ON_ERROR_STOP on

\if :{?uat_password}
\else
  \echo 'ERROR: uat_password is not set - see the header of this file'
  \quit
\endif
\if :{?prod_password}
\else
  \echo 'ERROR: prod_password is not set - see the header of this file'
  \quit
\endif

-- ---------- 1. Login roles (one per environment) ----------
SELECT 'CREATE ROLE ameer_erp_uat LOGIN'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ameer_erp_uat') \gexec
SELECT 'CREATE ROLE ameer_erp_prod LOGIN'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ameer_erp_prod') \gexec

ALTER ROLE ameer_erp_uat  WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
  CONNECTION LIMIT 20 PASSWORD :'uat_password';
ALTER ROLE ameer_erp_prod WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
  CONNECTION LIMIT 30 PASSWORD :'prod_password';

-- ---------- 2. Databases (owned by their own role) ----------
SELECT 'CREATE DATABASE ameer_erp_uat OWNER ameer_erp_uat ENCODING ''UTF8'' TEMPLATE template0'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'ameer_erp_uat') \gexec
SELECT 'CREATE DATABASE ameer_erp_prod OWNER ameer_erp_prod ENCODING ''UTF8'' TEMPLATE template0'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'ameer_erp_prod') \gexec

-- Only the matching role may connect (blocks every other login, incl. other apps)
REVOKE ALL ON DATABASE ameer_erp_uat  FROM PUBLIC;
REVOKE ALL ON DATABASE ameer_erp_prod FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE ameer_erp_uat  TO ameer_erp_uat;
GRANT CONNECT, TEMPORARY ON DATABASE ameer_erp_prod TO ameer_erp_prod;

-- Indian Standard Time for date() grouping, night closing, bill dates
ALTER DATABASE ameer_erp_uat  SET timezone TO 'Asia/Kolkata';
ALTER DATABASE ameer_erp_prod SET timezone TO 'Asia/Kolkata';

-- ---------- 3. Lock down the public schema inside each database ----------
\connect ameer_erp_uat
ALTER SCHEMA public OWNER TO ameer_erp_uat;
REVOKE ALL ON SCHEMA public FROM PUBLIC;

\connect ameer_erp_prod
ALTER SCHEMA public OWNER TO ameer_erp_prod;
REVOKE ALL ON SCHEMA public FROM PUBLIC;

-- ---------- 4. Verify ----------
\connect postgres
SELECT d.datname AS database,
       pg_get_userbyid(d.datdba) AS owner,
       d.datacl AS access
FROM pg_database d
WHERE d.datname LIKE 'ameer_erp_%'
ORDER BY 1;

SELECT rolname, rolsuper, rolcreatedb, rolconnlimit
FROM pg_roles WHERE rolname LIKE 'ameer_erp_%' ORDER BY 1;

\echo 'Done: ameer_erp_uat and ameer_erp_prod are ready.'
