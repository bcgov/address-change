-- Executed in the same transaction as the restore. Cooperating recovery Jobs
-- serialize here; a second attempt will see the first attempt's restored objects.
SELECT pg_advisory_xact_lock(hashtext(current_database()), hashtext('address-change-recovery'));

SELECT
  (SELECT datdba = (SELECT oid FROM pg_roles WHERE rolname = :'migration_user')
     FROM pg_database WHERE datname = current_database())
  AND NOT EXISTS (
    SELECT FROM pg_stat_activity
    WHERE datname = current_database() AND pid <> pg_backend_pid()
  )
  AND NOT EXISTS (
    SELECT FROM pg_namespace
    WHERE nspname NOT IN ('public', 'address_change', 'information_schema')
      AND nspname !~ '^pg_'
  )
  AND NOT EXISTS (
    SELECT FROM pg_namespace
    WHERE nspname = 'address_change'
      AND nspowner <> (SELECT oid FROM pg_roles WHERE rolname = :'migration_user')
  )
  AND NOT EXISTS (
    SELECT FROM pg_depend d JOIN pg_namespace n ON n.oid = d.refobjid
    WHERE d.refclassid = 'pg_namespace'::regclass
      AND n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
      -- Bootstrap installs default grants, which are permitted in an empty DB.
      AND d.classid <> 'pg_default_acl'::regclass
  )
  AND NOT EXISTS (SELECT FROM pg_largeobject_metadata)
  AS target_ready \gset

\if :target_ready
-- The archive supplies CREATE SCHEMA. No CASCADE: never remove dependent objects.
DROP SCHEMA IF EXISTS address_change;
\else
DO $$ BEGIN
  RAISE EXCEPTION 'Recovery requires an empty database owned by the migration role and no other connections';
END $$;
\endif
