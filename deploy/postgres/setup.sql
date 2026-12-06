-- TurboBid's database, roles and extensions (spec 011, H-5, U-6). Run by bootstrap.sh as the
-- postgres superuser; safe to run again. The two passwords come from the environment, so
-- they never appear on a command line.

\set ON_ERROR_STOP on
\getenv listing_password LISTING_DATABASE_PASSWORD
\getenv agent_password AGENT_DATABASE_PASSWORD

-- One role per service. Neither is a superuser.
SELECT 'CREATE ROLE turbobid_listing LOGIN'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'turbobid_listing') \gexec
SELECT 'CREATE ROLE turbobid_agent LOGIN'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'turbobid_agent') \gexec
ALTER ROLE turbobid_listing PASSWORD :'listing_password';
ALTER ROLE turbobid_agent PASSWORD :'agent_password';

SELECT 'CREATE DATABASE turbobid'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'turbobid') \gexec

-- Each service's migrations create its own schemas (listing and registry; agent), so both
-- roles may create schemas in this database. Nobody else may connect.
REVOKE ALL ON DATABASE turbobid FROM PUBLIC;
GRANT CONNECT, TEMPORARY, CREATE ON DATABASE turbobid TO turbobid_listing, turbobid_agent;

-- The service roles cannot create extensions; migrations may only assume these exist (U-6).
\connect turbobid
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
