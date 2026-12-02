#!/bin/bash
set -euo pipefail
export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGSSLMODE=disable
export ARCHIVE_ENDPOINT=https://fixture.invalid ARCHIVE_BUCKET=fixture ARCHIVE_PREFIX=backups
export MIGRATION_ROLE=address_change_migration RUNTIME_ROLE=address_change_runtime
export RECOVERY_PASSWORD=synthetic RECOVERY_OBJECT=fixture.sql.gz RECOVERY_DATABASE=address_change
export RECOVERY_MODE=existing-empty FIXTURE_ARCHIVE=/tmp/archive.sql.gz
initdb -D /tmp/pgdata -A trust >/dev/null
pg_ctl -D /tmp/pgdata -l /tmp/server.log -w start >/dev/null
trap 'pg_ctl -D /tmp/pgdata -m immediate stop >/dev/null' EXIT
sql() { psql -X -v ON_ERROR_STOP=1 -d "$1" -c "$2" >/dev/null; }
value() { psql -XAt -v ON_ERROR_STOP=1 -d "$1" -c "$2"; }
sql postgres "CREATE ROLE $MIGRATION_ROLE LOGIN PASSWORD 'synthetic-migration'; CREATE ROLE $RUNTIME_ROLE LOGIN PASSWORD 'synthetic-runtime';"
# All new targets now inherit the reviewed Spilo-like catalog baseline.
psql -X -v ON_ERROR_STOP=1 -d template1 -f /ac-backup/spilo-platform-fixture.sql >/dev/null
password_before=$(value postgres "SELECT rolpassword FROM pg_authid WHERE rolname='$MIGRATION_ROLE'")
sql postgres "CREATE DATABASE fixture_source OWNER $MIGRATION_ROLE"
sql fixture_source "SET ROLE $MIGRATION_ROLE; CREATE SCHEMA address_change; CREATE TABLE address_change.fixture_record(id integer PRIMARY KEY, payload text); INSERT INTO address_change.fixture_record VALUES (42,'synthetic-data');"
# Include the role section to ensure recovery preserves bootstrapped passwords.
pg_dumpall --roles-only --no-role-passwords | gzip > /tmp/archive.sql.gz
pg_dump -d fixture_source --schema=address_change | gzip >> /tmp/archive.sql.gz
/bin/bash /ac-backup/s3-operations.sh inspect > /tmp/inspect.log
grep -Fq 'ARCHIVE_SELECTED=fixture.sql.gz' /tmp/inspect.log
RECOVERY_OBJECT='' /bin/bash /ac-backup/s3-operations.sh inspect > /tmp/inspect.log
grep -Fq 'ARCHIVE_SELECTED=2026-12-01T00-00-00-fixture.sql.gz' /tmp/inspect.log
printf '%s\n' '-- PostgreSQL database dump' 'CREATE SCHEMA address_change;' | gzip > /tmp/empty.sql.gz
if FIXTURE_ARCHIVE=/tmp/empty.sql.gz /bin/bash /ac-backup/s3-operations.sh inspect > /tmp/inspect.log 2>&1; then
  echo 'Inspection accepted an archive with no tables'; exit 1
fi
printf 'corrupt' > /tmp/corrupt.sql.gz
if FIXTURE_ARCHIVE=/tmp/corrupt.sql.gz /bin/bash /ac-backup/s3-operations.sh inspect > /tmp/inspect.log 2>&1; then
  echo 'Inspection accepted a corrupt archive'; exit 1
fi
echo 'Inspection pinned supplied/latest archives and refused empty/corrupt backups'
reset_target() {
  sql postgres 'DROP DATABASE IF EXISTS address_change WITH (FORCE)'
  sql postgres "CREATE DATABASE address_change OWNER $MIGRATION_ROLE"
  sql address_change "CREATE SCHEMA address_change AUTHORIZATION $MIGRATION_ROLE; ALTER DEFAULT PRIVILEGES FOR ROLE $MIGRATION_ROLE IN SCHEMA address_change GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO $RUNTIME_ROLE;"
}
restore() { /bin/bash /ac-backup/s3-operations.sh restore > /tmp/result.log 2>&1; }
reject() {
  if restore; then echo "Unexpected recovery success: $1"; exit 1; fi
  echo "Rejected: $1"
}
reset_target
restore || { cat /tmp/result.log; exit 1; }
test "$(value address_change 'SELECT id FROM address_change.fixture_record')" = 42
test "$(value address_change "SELECT has_table_privilege('$RUNTIME_ROLE','address_change.fixture_record','SELECT')")" = t
test "$(value postgres "SELECT rolpassword FROM pg_authid WHERE rolname='$MIGRATION_ROLE'")" = "$password_before"
echo 'Restored existing bootstrapped database; runtime grants and passwords preserved'
test "$(value address_change "SELECT count(*) FROM pg_namespace WHERE nspname IN ('user_management','metric_helpers')")" = 2
test "$(value address_change "SELECT count(*) FROM pg_extension WHERE extname='pg_stat_statements'")" = 1
echo 'Inherited platform schemas, helper views/functions, and extension remain intact'
reject 'second restore into populated database'
test "$(value address_change 'SELECT count(*) FROM address_change.fixture_record')" = 1
for object in \
  'CREATE TABLE address_change.sentinel(id int)' \
  'CREATE VIEW address_change.sentinel AS SELECT 1 AS id' \
  'CREATE SEQUENCE address_change.sentinel' \
  "CREATE FUNCTION address_change.sentinel() RETURNS int LANGUAGE sql AS 'SELECT 1'" \
  'CREATE TABLE public.sentinel(id int)' \
  'CREATE TABLE user_management.sentinel(id int)' \
  'CREATE TABLE metric_helpers.table_bloat_table(id int)' \
  'CREATE VIEW metric_helpers.unreviewed AS SELECT 1 AS id' \
  "CREATE FUNCTION user_management.random_password(text) RETURNS text LANGUAGE sql AS 'SELECT NULL::text'" \
  'CREATE SCHEMA unexpected'; do
  reset_target
  sql address_change "$object"
  reject "$object"
done
reset_target
sql address_change "ALTER FUNCTION user_management.random_password(integer) OWNER TO $MIGRATION_ROLE"
reject 'platform helper with non-platform owner'
reset_target
sql address_change "ALTER SCHEMA metric_helpers OWNER TO $MIGRATION_ROLE"
reject 'platform schema with non-platform owner'
reset_target
sql address_change 'CREATE EXTENSION hstore SCHEMA public'
reject 'unreviewed public extension'
reset_target
sql postgres 'ALTER DATABASE address_change OWNER TO postgres'
reject 'wrong database owner'
reset_target
sql address_change 'ALTER SCHEMA address_change OWNER TO postgres'
reject 'wrong application schema owner'
test "$(value address_change "SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname='address_change'")" = postgres
reset_target
sql address_change 'SELECT lo_create(0)'
reject 'large object in target database'
test "$(value address_change 'SELECT count(*) FROM pg_largeobject_metadata')" = 1
for publication in \
  'CREATE PUBLICATION leftover FOR ALL TABLES' \
  'CREATE PUBLICATION leftover' \
  'CREATE PUBLICATION leftover FOR TABLES IN SCHEMA address_change'; do
  reset_target
  sql address_change "$publication"
  reject "$publication"
  test "$(value address_change "SELECT count(*) FROM pg_publication WHERE pubname='leftover'")" = 1
  test "$(value address_change "SELECT count(*) FROM pg_tables WHERE schemaname='address_change'")" = 0
done
reset_target
sql address_change "CREATE SUBSCRIPTION leftover CONNECTION 'host=127.0.0.1 port=1 dbname=fixture user=postgres' PUBLICATION source WITH (connect=false, enabled=false, create_slot=false, slot_name=NONE)"
reject 'existing disconnected subscription'
test "$(value address_change "SELECT count(*) FROM pg_subscription WHERE subname='leftover' AND subdbid=(SELECT oid FROM pg_database WHERE datname=current_database())")" = 1
sql address_change 'DROP SUBSCRIPTION leftover'
# A subscription in an unrelated database must not block the target.
sql fixture_source "CREATE SUBSCRIPTION unrelated CONNECTION 'host=127.0.0.1 port=1 dbname=fixture user=postgres' PUBLICATION source WITH (connect=false, enabled=false, create_slot=false, slot_name=NONE)"
restore || { cat /tmp/result.log; exit 1; }
test "$(value address_change 'SELECT id FROM address_change.fixture_record')" = 42
sql fixture_source 'DROP SUBSCRIPTION unrelated'
echo 'Replication state rejected without restoring data; another database subscription did not block recovery'
reset_target
psql -X -d address_change -c 'SELECT pg_sleep(30)' >/tmp/connection.log 2>&1 &
writer=$!
for attempt in {1..50}; do
  if [[ "$(value postgres "SELECT count(*) FROM pg_stat_activity WHERE datname='address_change'")" != 0 ]]; then break; fi
  sleep 0.1
done
reject 'other database connection'
kill "$writer"
wait "$writer" || true
# Disconnect the backend before further tests.
sql postgres "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='address_change'"
reset_target
printf '%s\n' '-- PostgreSQL database dump' 'CREATE SCHEMA address_change;' 'SELECT 1/0;' | gzip > /tmp/broken.sql.gz
FIXTURE_ARCHIVE=/tmp/broken.sql.gz reject 'invalid archive SQL'
test "$(value address_change "SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname='address_change'")" = "$MIGRATION_ROLE"
echo 'Failed restore rolled back schema preparation'
sql postgres 'DROP DATABASE address_change'
reject 'missing bootstrapped database'
test "$(value postgres "SELECT count(*) FROM pg_database WHERE datname='address_change'")" = 0
export RECOVERY_MODE=new-database RECOVERY_DATABASE=address_change_recovered
restore || { cat /tmp/result.log; exit 1; }
test "$(value address_change_recovered 'SELECT id FROM address_change.fixture_record')" = 42
echo 'Original new-database mode restored into a separate database'
