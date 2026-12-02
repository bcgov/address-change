"""Synthetic CLI fixtures; never access S3, Vault, or an OpenShift cluster."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

CHART = Path(__file__).resolve().parents[1]


class S3OperationTests(unittest.TestCase):
    def test_verification_selects_the_exact_uploaded_archive_even_if_latest_is_later(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            aws = folder / 'aws'
            aws.write_text('''#!/bin/bash
printf '%s\\n' "$*" >> "$AWS_CALLS"
case " $* " in
  *" s3 ls "*) printf '2999-01-01 00:00:00 123 2999-01-01-future.sql.gz\\n';;
  *" s3 cp "*)
    destination="${@: -1}"
    [[ "$destination" == s3://* ]] || cp "$FIXTURE_ARCHIVE" "$destination";;
  *) exit 99;;
esac
''')
            verify = folder / 'verify-fixture.sh'
            verify.write_text('#!/bin/bash\nprintf "Successfully verified backup: %s\\n" "$*"\n')
            for name in ('pg_dumpall', 'pg_dump'):
                client = folder / name
                client.write_text('#!/bin/bash\nprintf "%s\\n" "-- synthetic dump"\n')
                client.chmod(0o755)
            aws.chmod(0o755)
            script = (CHART / 'files/s3-operations.sh').read_text()
            script = script.replace('/s3-client/aws', str(aws)).replace('/backups/operation.', str(folder / 'operation.'))
            script = script.replace('/bin/bash /backup.sh', f'/bin/bash {verify}')
            path = folder / 'operations.sh'
            path.write_text(script)
            fixture = folder / 'fixture.sql.gz'
            import gzip
            fixture.write_bytes(gzip.compress(b'-- synthetic archive\n'))
            env = dict(os.environ, PATH=f'{folder}:{os.environ["PATH"]}', VAULT_ENABLED='false',
                       ARCHIVE_ENDPOINT='https://fixture.invalid', ARCHIVE_BUCKET='fixture', ARCHIVE_PREFIX='backups',
                       DATABASE_USER='synthetic_user', DATABASE_PASSWORD='synthetic_password',
                       FIXTURE_ARCHIVE=str(fixture), AWS_CALLS=str(folder / 'aws-calls'))
            backup = subprocess.run(['/bin/bash', str(path), 'backup'], env=env, text=True, capture_output=True)
            self.assertEqual(backup.returncode, 0, backup.stdout + backup.stderr)
            uploaded = next(line.removeprefix('BACKUP_UPLOADED=') for line in backup.stdout.splitlines()
                            if line.startswith('BACKUP_UPLOADED='))
            selected = subprocess.run(['/bin/bash', str(path), 'verify', uploaded], env=env,
                                      text=True, capture_output=True)
            self.assertEqual(selected.returncode, 0, selected.stdout + selected.stderr)
            calls = (folder / 'aws-calls').read_text()
            self.assertNotIn(' s3 ls ', calls)
            self.assertIn(f's3://fixture/backups/{uploaded}', calls)
            self.assertIn(uploaded, selected.stdout)
            default = subprocess.run(['/bin/bash', str(path), 'verify'], env=env, text=True, capture_output=True)
            self.assertEqual(default.returncode, 0, default.stdout + default.stderr)
            self.assertIn('2999-01-01-future.sql.gz', default.stdout)
            invalid = subprocess.run(['/bin/bash', str(path), 'verify', '../bad.sql.gz'], env=env,
                                     text=True, capture_output=True)
            self.assertNotEqual(invalid.returncode, 0)


if __name__ == '__main__':
    unittest.main()
