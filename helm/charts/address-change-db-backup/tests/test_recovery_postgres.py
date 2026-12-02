"""Opt-in isolated PostgreSQL tests; no cluster, S3, or Vault credentials are used.

RUN_POSTGRES_RECOVERY_TESTS=1 python3 tests/test_recovery_postgres.py
Requires Docker, Helm, PyYAML, and built chart dependencies.
Uses a synthetic Spilo-like catalog fixture and PostgreSQL's real
pg_stat_statements extension; a live Spilo environment drill is still required.
"""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

import yaml

CHART = Path(__file__).resolve().parents[1]


@unittest.skipUnless(os.environ.get('RUN_POSTGRES_RECOVERY_TESTS') == '1',
                     'Set RUN_POSTGRES_RECOVERY_TESTS=1 to run isolated Docker tests')
class RecoveryPostgresTests(unittest.TestCase):
    def test_restore_modes_and_refusal_guards(self):
        rendered = subprocess.run([
            'helm', 'template', 'address-change-db-backup', str(CHART),
            '--set', 'backup-storage.enabled=false', '--set', 's3.endpoint=https://fixture.invalid',
            '--set', 's3.bucket=fixture', '--set', 'vault.enabled=true',
            '--set', 'vault.role=fixture', '--set', 'vault.databasePath=fixture/data/db',
            '--set', 'vault.s3Path=fixture/data/s3',
        ], text=True, capture_output=True, check=True)
        resources = list(yaml.safe_load_all(rendered.stdout))
        data = next(x for x in resources if x and x['kind'] == 'ConfigMap')['data']
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            folder.chmod(0o755)
            for name in ['s3-operations.sh', 'recovery-prepare.sql', 'recovery-grants.sql']:
                (folder / name).write_text(data[name])
            (folder / 'test.sh').write_text((CHART / 'tests/recovery-postgres.sh').read_text())
            (folder / 'spilo-platform-fixture.sql').write_text(
                (CHART / 'tests/spilo-platform-fixture.sql').read_text())
            client = folder / 'client'
            client.mkdir()
            aws = client / 'aws'
            aws.write_text('#!/bin/sh\ncase " $* " in *" s3 ls "*) printf "2026-12-01 00:00:00 123 2026-12-01T00-00-00-fixture.sql.gz\\n"; exit 0;; esac\nfor last; do :; done\ncp "$FIXTURE_ARCHIVE" "$last"\n')
            aws.chmod(0o755)
            result = subprocess.run([
                'docker', 'run', '--rm', '--network', 'none', '--user', 'postgres',
                '--tmpfs', '/tmp:mode=1777', '--tmpfs', '/backups:mode=1777',
                '-v', f'{folder}:/ac-backup:ro', '-v', f'{client}:/s3-client:ro',
                '--entrypoint', '/bin/bash', 'postgres:18.7-alpine', '/ac-backup/test.sh',
            ], text=True, capture_output=True, timeout=180)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            print(result.stdout)


if __name__ == '__main__':
    unittest.main()
