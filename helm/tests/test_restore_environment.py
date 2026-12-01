"""Offline destructive-boundary tests. Uses fake oc/Helm; never contacts a cluster."""
from copy import deepcopy
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import yaml

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('restore', ROOT / '.github/scripts/restore-environment.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
ENV = dict(OC_NAMESPACE='b5cfc6-test', TARGET_ENV='test', DEPLOYMENT_TARGET='test',
           CONFIRM_NAMESPACE='b5cfc6-test', GITHUB_RUN_ID='123', IMAGE_TAG='115',
           GITHUB_REPOSITORY='bcgov/address-change')


def resource(kind, name, labels=None, **extra):
    return dict(kind=kind, metadata=dict(name=name, labels=labels or {}), **extra)


class FakeRestore(module.Restore):
    def __init__(self, items=(), holder=None):
        super().__init__()
        self.items = deepcopy(list(items))
        self.holder = holder
        self.calls = []

    def oc(self, *args, payload=None):
        self.calls.append(args)
        if args[:2] == ('get', 'lease'):
            return json.dumps({'spec': {'holderIdentity': self.holder}}) if self.holder else ''
        if args[:2] == ('create', '-f'):
            self.holder = payload['spec']['holderIdentity']
            return ''
        if args[0] == 'get':
            return json.dumps({'items': self.items})
        if args[0] == 'delete':
            kind, name = args[1].split('/')
            if kind == 'PersistentVolumeClaim':
                assert not any(i['kind'] == 'Pod' and self.owned(i) for i in self.items)
            self.items = [i for i in self.items if (i['kind'], i['metadata']['name']) != (kind, name)]
            return ''
        raise AssertionError(args)


class RestoreEnvironmentTests(unittest.TestCase):
    def setUp(self):
        self.env = patch.dict(os.environ, ENV)
        self.env.start()
        self.addCleanup(self.env.stop)

    def helm(self, args, payload=None):
        if args[0] == 'gh':
            return ''
        self.assertEqual(args[0], 'helm')
        self.assertIn('b5cfc6-test', args)
        if args[1] == 'list':
            self.assertIn('--all', args)
            return json.dumps([{'name': name} for name in module.RELEASES])
        self.assertEqual(args[1], 'uninstall')
        self.assertIn(args[2], module.RELEASES)
        return ''

    def test_teardown_preserves_unrelated_resources_and_waits_before_pvc_delete(self):
        app = {'app': 'address-change-test'}
        db = {'app.kubernetes.io/instance': 'address-change-db'}
        keep = [resource('ConfigMap', 'kube-root-ca.crt'), resource('ConfigMap', 'platform-config'),
                resource('Deployment', 'unrelated'), resource('PersistentVolumeClaim', 'other-data')]
        remove = [resource('Deployment', 'address-change-test-backend', app),
                  resource('HorizontalPodAutoscaler', 'address-change-test-backend', app),
                  resource('CronJob', 'address-change-test-flat-files', app),
                  resource('StatefulSet', 'address-change-db-patroni', db),
                  resource('Pod', 'address-change-db-patroni-0', db),
                  resource('ConfigMap', 'address-change-db-leader'),
                  resource('PersistentVolumeClaim', 'storage-volume-address-change-db-patroni-0')]
        runner = FakeRestore(keep + remove)
        with patch.object(module, 'run', side_effect=self.helm):
            runner.teardown()
        self.assertEqual(runner.items, keep)
        self.assertEqual(runner.holder, '123')  # Retained until successful app/backup validation.
        deleted = [c[1] for c in runner.calls if c[0] == 'delete']
        self.assertEqual(deleted[0], 'HorizontalPodAutoscaler/address-change-test-backend')
        self.assertEqual(deleted[-1], 'PersistentVolumeClaim/storage-volume-address-change-db-patroni-0')
        self.assertFalse(any('/kube-root-ca.crt' in c for c in deleted))

    def test_wrong_confirmation_platform_and_environment_mismatch_are_rejected(self):
        for updates in [dict(CONFIRM_NAMESPACE='prod'), dict(OC_NAMESPACE='openshift-config'),
                        dict(OC_NAMESPACE='b5cfc6-prod', CONFIRM_NAMESPACE='b5cfc6-prod'),
                        dict(OC_NAMESPACE='b5cfc6-tools', CONFIRM_NAMESPACE='b5cfc6-tools')]:
            with self.subTest(updates=updates), patch.dict(os.environ, updates):
                with self.assertRaises(ValueError):
                    FakeRestore().teardown()

    def test_active_job_and_foreign_target_prevent_deletion(self):
        for item in [resource('Job', 'running', {'app': 'address-change-test'}, status={'active': 1}),
                     resource('Deployment', 'other-zone', {'app': 'address-change-other'})]:
            runner = FakeRestore([item])
            with patch.object(module, 'run', side_effect=self.helm), self.assertRaises(ValueError):
                runner.teardown()
            self.assertFalse(any(c[0] == 'delete' for c in runner.calls))

    def test_another_run_cannot_steal_maintenance_lock(self):
        runner = FakeRestore(holder='999')
        with self.assertRaises(ValueError):
            runner.teardown()
        self.assertEqual(runner.holder, '999')
        self.assertFalse(any(c[0] in ('delete', 'create') for c in runner.calls))

    def test_new_empty_namespace_is_supported(self):
        with patch.dict(os.environ, dict(OC_NAMESPACE='b5cfc6-recovery', CONFIRM_NAMESPACE='b5cfc6-recovery',
                                        DEPLOYMENT_TARGET='test-recovery')):
            runner = FakeRestore()
            with patch.object(module, 'run', side_effect=lambda args: '' if args[0] == 'gh' else '[]'):
                runner.teardown()
            self.assertFalse(any(c[0] == 'delete' for c in runner.calls))

    def test_inflight_deployment_blocks_teardown(self):
        runner = FakeRestore()
        with patch.object(module, 'run', return_value='999\t.github/workflows/release.yml\n'), self.assertRaises(ValueError):
            runner.teardown()
        self.assertFalse(any(c[0] == 'delete' for c in runner.calls))

    def test_verification_failure_keeps_lock_and_scheduled_jobs_stopped(self):
        runner = module.Restore()
        calls = []

        def fake_oc(*args, **kwargs):
            calls.append(args)
            if args[:2] == ('get', 'lease'):
                return json.dumps({'spec': {'holderIdentity': '123'}})
            if args[0] == 'exec' and args[-1] == 'verify':
                raise RuntimeError('Synthetic verification failure')
            return ''

        with patch.object(runner, 'oc', side_effect=fake_oc), self.assertRaises(RuntimeError):
            runner.finish()
        self.assertFalse(any(c[0] in ('delete', 'patch') for c in calls))

    def test_script_inspection_handles_configmap_and_job_and_exports_selected_archive(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            oc = folder / 'oc'
            oc.write_text('''#!/bin/bash
case " $* " in
  *" login "*) exit 0;;
  *" get lease "*) exit 0;;
  *" create "*) cat >/dev/null; printf 'configmap/fixture-scripts\\njob.batch/fixture-inspect\\n';;
  *" get job.batch/fixture-inspect "*) printf 'Complete ';;
  *" logs job.batch/fixture-inspect "*) printf 'ARCHIVE_SELECTED=2026-12-01-fixture.sql.gz\\n';;
  *) exit 99;;
esac
''')
            helm = folder / 'helm'
            helm.write_text('''#!/bin/bash
case "$1" in
  repo|dependency) exit 0;;
  template)
    [[ " $* " == *" recovery.standaloneScripts=true "* ]] || exit 98
    [[ " $* " == *" templates/archive-check-job.yaml "* ]] || exit 97
    printf 'synthetic manifests\\n';;
  *) exit 99;;
esac
''')
            oc.chmod(0o755)
            helm.chmod(0o755)
            output = folder / 'output'
            env = dict(os.environ, PATH=f'{folder}:{os.environ["PATH"]}', OC_SERVER='https://fixture.invalid',
                       OC_TOKEN='synthetic-test-token', OPERATION='inspect-backup', RECOVERY_ARCHIVE='',
                       S3_ENDPOINT='https://fixture.invalid', S3_BUCKET='fixture', GITHUB_OUTPUT=str(output))
            result = subprocess.run(['/bin/bash', '.github/scripts/address-change-database.sh'],
                                    cwd=ROOT, env=env, text=True, capture_output=True)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertEqual(output.read_text(), 'archive=2026-12-01-fixture.sql.gz\n')

    def test_context_defaults_and_separate_application_s3_override(self):
        env = dict(OC_NAMESPACE='b5cfc6-recovery-test', TARGET_ENV='test',
                   VAULT_S3_PATH='backup/data/s3')
        script = '. .github/scripts/address-change-context.sh; printf "%s\\n" "$VAULT_ROLE" "$VAULT_SERVICE_ACCOUNT" "$VAULT_APP_S3_PATH" "$VAULT_S3_PATH"'
        result = subprocess.run(['/bin/bash', '-ec', script], cwd=ROOT, env=env,
                                text=True, capture_output=True, check=True)
        self.assertEqual(result.stdout.splitlines(), ['b5cfc6-nonprod', 'b5cfc6-vault',
                         'b5cfc6-nonprod/data/address-change-api-test/address-change-s3', 'backup/data/s3'])

    def test_parent_pins_archive_before_teardown_and_deploys_app_after_restore(self):
        flow = yaml.load((ROOT / '.github/workflows/restore-environment.yml').read_text(), Loader=yaml.BaseLoader)
        steps = flow['jobs']['rebuild']['steps']
        inspect = next(i for i, s in enumerate(steps) if s.get('id') == 'archive')
        teardown = next(i for i, s in enumerate(steps) if s.get('run', '').endswith('teardown'))
        restore = next(s for s in steps if 'OPERATION=recover' in s.get('run', ''))
        self.assertLess(inspect, teardown)
        self.assertEqual(restore['env']['RECOVERY_ARCHIVE'], '${{ steps.archive.outputs.archive }}')
        self.assertEqual(flow['jobs']['application']['needs'], ['rebuild'])
        self.assertEqual(flow['jobs']['application']['with']['force_suspend_jobs'], 'true')
        self.assertEqual(flow['jobs']['backup']['needs'], ['rebuild', 'application'])
        self.assertEqual(flow['on']['workflow_dispatch']['inputs']['resume_scheduled_jobs']['default'], 'false')


if __name__ == '__main__':
    unittest.main()
