-- Executed in the same transaction as the restore. Cooperating recovery Jobs
-- serialize here; a second attempt will see the first attempt's restored objects.
SELECT pg_advisory_xact_lock(hashtext(current_database()), hashtext('address-change-recovery'));

-- Reviewed baseline: zalando/spilo tag 4.1-p2, post_init.sh,
-- create_user_functions.sql, and metric_helpers.sql. Permit only these
-- postgres-owned platform identities and reviewed extension members, not all
-- objects in public or the platform schemas. Never remove platform objects.
WITH RECURSIVE platform_extensions AS (
  SELECT e.oid FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
  WHERE e.extname IN ('pg_stat_statements', 'pg_stat_kcache', 'set_user')
    AND n.nspname = 'public'
    AND e.extowner = (SELECT oid FROM pg_roles WHERE rolname = 'postgres' AND rolsuper)
), platform_roots(classid, objid) AS (
  SELECT 'pg_extension'::regclass::oid, oid FROM platform_extensions
  UNION
  SELECT d.classid, d.objid FROM pg_depend d
  WHERE d.refclassid = 'pg_extension'::regclass AND d.deptype = 'e'
    AND d.refobjid IN (SELECT oid FROM platform_extensions)
  UNION
  SELECT 'pg_proc'::regclass::oid, p.oid
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE p.proowner = (SELECT oid FROM pg_roles WHERE rolname = 'postgres' AND rolsuper)
    AND n.nspowner = p.proowner AND p.prokind = 'f'
    AND (n.nspname::text, p.proname::text, oidvectortypes(p.proargtypes)) IN (VALUES
      ('user_management', 'random_password', 'integer'),
      ('user_management', 'create_application_user', 'text'),
      ('user_management', 'create_user', 'text'),
      ('user_management', 'create_role', 'text'),
      ('user_management', 'create_application_user_or_change_password', 'text, text'),
      ('user_management', 'revoke_admin', 'text'),
      ('user_management', 'drop_user', 'text'),
      ('user_management', 'drop_role', 'text'),
      ('user_management', 'terminate_backend', 'integer'),
      ('metric_helpers', 'get_table_bloat_approx', ''),
      ('metric_helpers', 'get_btree_bloat_approx', ''),
      ('metric_helpers', 'pg_stat_statements', 'boolean'),
      ('metric_helpers', 'get_nearly_exhausted_sequences', 'double precision')
    )
  UNION
  SELECT 'pg_class'::regclass::oid, c.oid
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'metric_helpers' AND c.relkind = 'v'
    AND c.relname IN ('table_bloat', 'index_bloat', 'pg_stat_statements', 'nearly_exhausted_sequences')
    AND c.relowner = n.nspowner
    AND c.relowner = (SELECT oid FROM pg_roles WHERE rolname = 'postgres' AND rolsuper)
), platform_objects(classid, objid) AS (
  SELECT classid, objid FROM platform_roots
  UNION
  -- Include internal/automatic objects such as view rules and row/array types.
  -- Normal dependents are deliberately excluded (e.g. an application table).
  SELECT d.classid, d.objid FROM pg_depend d JOIN platform_objects p
    ON d.refclassid = p.classid AND d.refobjid = p.objid
  WHERE d.deptype IN ('i', 'a')
)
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
      AND NOT (
        nspname IN ('user_management', 'metric_helpers')
        AND nspowner = (SELECT oid FROM pg_roles WHERE rolname = 'postgres' AND rolsuper)
      )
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
      AND NOT EXISTS (
        SELECT FROM platform_objects p WHERE p.classid = d.classid AND p.objid = d.objid
      )
  )
  AND NOT EXISTS (SELECT FROM pg_largeobject_metadata)
  -- Replication state is database-wide and may have no schema dependency.
  -- A FOR ALL TABLES publication would automatically include restored tables.
  AND NOT EXISTS (SELECT FROM pg_publication)
  AND NOT EXISTS (
    SELECT FROM pg_subscription
    WHERE subdbid = (SELECT oid FROM pg_database WHERE datname = current_database())
  )
  AS target_ready \gset

\if :target_ready
-- The archive supplies CREATE SCHEMA. No CASCADE: never remove dependent objects.
DROP SCHEMA IF EXISTS address_change;
\else
DO $$ BEGIN
  RAISE EXCEPTION 'Recovery requires an empty database owned by the migration role and no other connections';
END $$;
\endif
