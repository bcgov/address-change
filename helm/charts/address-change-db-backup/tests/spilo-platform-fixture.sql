-- Synthetic catalog fixture for the reviewed Spilo 4.1-p2 identities.
-- Sources: https://github.com/zalando/spilo/tree/4.1-p2/postgres-appliance/scripts
-- post_init.sh, create_user_functions.sql, metric_helpers.sql.
-- Bodies intentionally use synthetic values; these are not operational helpers.
-- Use the real PostgreSQL extension to exercise extension-member dependencies.
CREATE EXTENSION pg_stat_statements SCHEMA public;
CREATE SCHEMA user_management AUTHORIZATION postgres;
CREATE SCHEMA metric_helpers AUTHORIZATION postgres;

CREATE FUNCTION user_management.random_password(integer) RETURNS text
  LANGUAGE sql AS 'SELECT ''synthetic''::text';
CREATE FUNCTION user_management.create_application_user(text) RETURNS text
  LANGUAGE sql AS 'SELECT ''synthetic''::text';
CREATE FUNCTION user_management.create_user(text) RETURNS void LANGUAGE sql AS 'SELECT';
CREATE FUNCTION user_management.create_role(text) RETURNS void LANGUAGE sql AS 'SELECT';
CREATE FUNCTION user_management.create_application_user_or_change_password(text,text)
  RETURNS void LANGUAGE sql AS 'SELECT';
CREATE FUNCTION user_management.revoke_admin(text) RETURNS void LANGUAGE sql AS 'SELECT';
CREATE FUNCTION user_management.drop_user(text) RETURNS void LANGUAGE sql AS 'SELECT';
CREATE FUNCTION user_management.drop_role(text) RETURNS void LANGUAGE sql AS 'SELECT';
CREATE FUNCTION user_management.terminate_backend(integer) RETURNS boolean
  LANGUAGE sql AS 'SELECT false';

CREATE FUNCTION metric_helpers.get_table_bloat_approx() RETURNS integer
  LANGUAGE sql AS 'SELECT 1';
CREATE FUNCTION metric_helpers.get_btree_bloat_approx() RETURNS integer
  LANGUAGE sql AS 'SELECT 1';
CREATE FUNCTION metric_helpers.pg_stat_statements(boolean) RETURNS SETOF public.pg_stat_statements
  LANGUAGE sql AS 'SELECT * FROM public.pg_stat_statements WHERE false';
CREATE FUNCTION metric_helpers.get_nearly_exhausted_sequences(double precision) RETURNS integer
  LANGUAGE sql AS 'SELECT 1';
CREATE VIEW metric_helpers.table_bloat AS SELECT metric_helpers.get_table_bloat_approx() AS id;
CREATE VIEW metric_helpers.index_bloat AS SELECT metric_helpers.get_btree_bloat_approx() AS id;
CREATE VIEW metric_helpers.pg_stat_statements AS SELECT * FROM metric_helpers.pg_stat_statements(true);
CREATE VIEW metric_helpers.nearly_exhausted_sequences AS
  SELECT metric_helpers.get_nearly_exhausted_sequences(0.8) AS id;
