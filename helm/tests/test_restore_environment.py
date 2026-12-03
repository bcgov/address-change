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
from types import SimpleNamespace
from contextlib import redirect_stdout
from io import StringIO

import yaml

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('restore', ROOT / '.github/scripts/restore-environment.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
ENV = dict(OC_NAMESPACE='b5cfc6-test', TARGET_ENV='test', DEPLOYMENT_TARGET='test',
           CONFIRM_NAMESPACE='b5cfc6-test', GITHUB_RUN_ID='123', GITHUB_RUN_ATTEMPT='1', IMAGE_TAG='115',
           GITHUB_REPOSITORY='bcgov/address-change', CONFIGURED_NAMESPACE='b5cfc6-test',
           S3_PREFIX='address_change_db_backups', BACKUP_PREFIX='',
           RESUME_SCHEDULED_JOBS='false',
           PATRONI_VALUES_FILE='helm/charts/patroni/values.yaml')


def resource(kind, name, labels=None, **extra):
    return dict(kind=kind, metadata=dict(name=name, labels=labels or {}), **extra)


class FakeRestore(module.Restore):
    def __init__(self, items=(), holder=None):
        super().__init__()
        self.items = deepcopy(list(items))
        self.holder = holder
        self.calls = []

    def replacement_plan(self):
        return dict(kind='StatefulSet', metadata={'name': 'address-change-db-patroni'}, spec={'replicas': 3,
            'template': {'metadata': {'labels': {'app.kubernetes.io/name': 'patroni',
                                               'app.kubernetes.io/instance': 'address-change-db'}}},
            'volumeClaimTemplates': [{'metadata': {'name': 'storage-volume'}, 'spec': {
                'storageClassName': 'netapp-block-standard',
                'resources': {'requests': {'storage': '1Gi'}}}}]})

    def oc(self, *args, payload=None):
        self.calls.append(args)
        if args[:2] == ('get', 'lease'):
            return json.dumps({'spec': {'holderIdentity': self.holder}}) if self.holder else ''
        if args[:2] == ('create', '-f'):
            self.holder = payload['spec']['holderIdentity']
            return ''
        if args[0] == 'get':
            return json.dumps({'items': self.items})
        if args[:2] == ('patch', 'cronjob'):
            return ''
        if args[0] == 'delete':
            kind, name = args[1].split('/')
            if kind == 'PersistentVolumeClaim':
                assert not any(i['kind'] == 'Pod' and self.owned(i) for i in self.items)
            removed = [i for i in self.items if (i['kind'], i['metadata']['name']) == (kind, name)]
            while removed:
                uids = {i['metadata']['uid'] for i in removed if i['metadata'].get('uid')}
                self.items = [i for i in self.items if i not in removed]
                removed = [i for i in self.items if any(ref.get('uid') in uids
                           for ref in i['metadata'].get('ownerReferences', []))]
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
            self.assertNotIn('--all', args)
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
                  resource('PersistentVolumeClaim', 'storage-volume-address-change-db-patroni-0',
                           spec={'storageClassName': 'netapp-block-standard',
                                 'resources': {'requests': {'storage': '1Gi'}}},
                           status={'capacity': {'storage': '1Gi'}})]
        runner = FakeRestore(keep + remove)
        runner.items[len(keep) + 3]['metadata']['uid'] = 'patroni-sts'
        runner.items[len(keep) + 4]['metadata']['ownerReferences'] = [{'kind': 'StatefulSet', 'uid': 'patroni-sts'}]
        with patch.object(module, 'run', side_effect=self.helm):
            runner.teardown()
        self.assertEqual(runner.items, keep)
        self.assertEqual(runner.holder, '123')  # Retained until successful app/backup validation.
        deleted = [c[1] for c in runner.calls if c[0] == 'delete']
        self.assertEqual(deleted[0], 'HorizontalPodAutoscaler/address-change-test-backend')
        self.assertEqual(deleted[-1], 'PersistentVolumeClaim/storage-volume-address-change-db-patroni-0')
        self.assertFalse(any('/kube-root-ca.crt' in c for c in deleted))

    def test_controller_owned_resources_are_garbage_collected_without_explicit_delete(self):
        app = {'app': 'address-change-test'}
        deployment = resource('Deployment', 'address-change-test-backend', app)
        deployment['metadata']['uid'] = 'deployment-uid'
        replica = resource('ReplicaSet', 'address-change-test-backend-abc', app)
        replica['metadata'].update(uid='replica-uid', ownerReferences=[{'kind': 'Deployment', 'uid': 'deployment-uid'}])
        pod = resource('Pod', 'backend-pod', app)
        pod['metadata']['ownerReferences'] = [{'kind': 'ReplicaSet', 'uid': 'replica-uid'}]
        service = resource('Service', 'address-change-test-backend', app)
        service['metadata']['uid'] = 'service-uid'
        slice = resource('EndpointSlice', 'address-change-test-backend-abc', app)
        slice['metadata']['ownerReferences'] = [{'kind': 'Service', 'uid': 'service-uid', 'controller': True}]
        endpoints = resource('Endpoints', 'address-change-test-backend', app)
        endpoints['metadata']['ownerReferences'] = [{'kind': 'Service', 'uid': 'service-uid'}]
        cron = resource('CronJob', 'address-change-test-flat-files', app)
        cron['metadata']['uid'] = 'cron-uid'
        job = resource('Job', 'delivery-history', app, status={'conditions': [{'type': 'Complete', 'status': 'True'}]})
        job['metadata']['ownerReferences'] = [{'kind': 'CronJob', 'uid': 'cron-uid'}]
        runner = FakeRestore([deployment, replica, pod, service, slice, endpoints, cron, job])
        with patch.object(module, 'run', side_effect=self.helm):
            runner.teardown()
        deletes = [c[1] for c in runner.calls if c[0] == 'delete']
        self.assertFalse(any(c.startswith(('EndpointSlice/', 'Endpoints/', 'ReplicaSet/', 'Pod/', 'Job/')) for c in deletes))
        self.assertEqual(runner.items, [])

    def test_pod_cleanup_is_observed_and_never_forced_before_pvc_deletion(self):
        pod = resource('Pod', 'address-change-db-patroni-0', {'app.kubernetes.io/instance': 'address-change-db'})
        runner = FakeRestore()
        with patch.object(runner, 'inventory_owned', side_effect=[[pod], []]), patch.object(module.time, 'sleep') as sleep:
            runner.wait_for_owned_pods()
        sleep.assert_called_once_with(5)
        with patch.object(runner, 'inventory_owned', return_value=[pod]), \
                patch.object(module.time, 'monotonic', side_effect=[0, 601]), self.assertRaisesRegex(ValueError, 'Owned pods remain'):
            runner.wait_for_owned_pods()
        self.assertEqual(runner.calls, [])

    def test_release_listing_failure_does_not_stop_or_delete_workloads(self):
        items = [resource('Deployment', 'address-change-test-backend', {'app': 'address-change-test'}),
                 resource('CronJob', 'address-change-test-flat-files', {'app': 'address-change-test'})]
        runner = FakeRestore(items)

        def failing_list(args):
            if args[:2] == ['helm', 'list']:
                raise RuntimeError('Synthetic Helm listing failure')
            self.assertEqual(args[0], 'gh')
            return ''

        with patch.object(module, 'run', side_effect=failing_list), self.assertRaisesRegex(RuntimeError, 'listing failure'):
            runner.teardown()
        self.assertFalse(any(c[0] in ('patch', 'delete') for c in runner.calls))
        self.assertEqual(runner.items, items)

    def test_production_helm_list_arguments_parse_with_real_cli_without_cluster_access(self):
        runner = FakeRestore()
        with patch.object(module, 'run', side_effect=self.helm) as commands:
            runner.teardown()
        args = next(call.args[0] for call in commands.call_args_list if call.args[0][:2] == ['helm', 'list'])
        # --help parses the actual production flags but exits before any API call.
        result = subprocess.run([*args, '--help'], text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_unknown_flag_diagnostic_does_not_echo_other_stderr(self):
        result = SimpleNamespace(returncode=1, stdout='', stderr='Error: unknown flag: --all\nprivate-server-details')
        with patch.object(module.subprocess, 'run', return_value=result), self.assertRaises(RuntimeError) as error:
            module.run(['helm', 'list', '--all'])
        self.assertIn('unsupported CLI flag --all', str(error.exception))
        self.assertNotIn('private-server-details', str(error.exception))

    def test_idempotent_delete_retries_transient_transport_errors_without_logging_details(self):
        args = ['oc', '-n', 'b5cfc6-test', 'delete', 'CronJob/address-change-test-data-purge',
                '--ignore-not-found', '--cascade=foreground', '--wait=true', '--timeout=10m']
        failed = SimpleNamespace(returncode=1, stdout='', stderr='Unable to connect to the server: i/o timeout\nprivate-details')
        success = SimpleNamespace(returncode=0, stdout='deleted', stderr='')
        logs = StringIO()
        with patch.object(module.subprocess, 'run', side_effect=[failed, failed, success]) as execute, \
                patch.object(module.time, 'sleep') as sleep, redirect_stdout(logs):
            self.assertEqual(module.run(args), 'deleted')
        self.assertEqual(execute.call_count, 3)
        self.assertEqual([call.args[0] for call in sleep.call_args_list], [2, 4])
        self.assertIn('CronJob/address-change-test-data-purge', logs.getvalue())
        self.assertNotIn('private-details', logs.getvalue())

    def test_permanent_or_wait_errors_stop_without_retry_and_identify_resource(self):
        args = ['oc', '-n', 'b5cfc6-test', 'delete', 'CronJob/address-change-test-data-purge', '--ignore-not-found']
        for stderr, expected in [('Error from server (Forbidden): private-details', 'Forbidden'),
                                 ('error: timed out waiting for the condition', 'wait timed out')]:
            result = SimpleNamespace(returncode=1, stdout='', stderr=stderr)
            with patch.object(module.subprocess, 'run', return_value=result) as execute, \
                    patch.object(module.time, 'sleep') as sleep, self.assertRaises(RuntimeError) as error:
                module.run(args)
            self.assertEqual(execute.call_count, 1)
            sleep.assert_not_called()
            self.assertIn(expected, str(error.exception))
            self.assertIn('CronJob/address-change-test-data-purge', str(error.exception))
            self.assertIn('namespace b5cfc6-test', str(error.exception))
            self.assertNotIn('private-details', str(error.exception))

    def test_transient_retries_are_bounded_and_do_not_replay_other_writes(self):
        result = SimpleNamespace(returncode=1, stdout='', stderr='Unable to connect to the server: connection reset\nprivate-details')
        for args, count in [(['oc', '-n', 'b5cfc6-test', 'delete', 'Pod/fixture', '--ignore-not-found'], 3),
                            (['helm', 'install', 'fixture'], 1),
                            (['oc', '-n', 'b5cfc6-test', 'patch', 'cronjob', 'fixture', '-p', '{"password":"private-details"}'], 1),
                            (['oc', '-n', 'b5cfc6-test', 'create', '-f', '-'], 1)]:
            with patch.object(module.subprocess, 'run', return_value=result) as execute, \
                    patch.object(module.time, 'sleep'), redirect_stdout(StringIO()), self.assertRaises(RuntimeError) as error:
                module.run(args)
            self.assertEqual(execute.call_count, count)
            self.assertNotIn('private-details', str(error.exception))

    def test_wrong_confirmation_platform_and_environment_mismatch_are_rejected(self):
        for updates in [dict(CONFIRM_NAMESPACE='prod'), dict(OC_NAMESPACE='openshift-config'),
                        dict(OC_NAMESPACE='b5cfc6-prod', CONFIRM_NAMESPACE='b5cfc6-prod'),
                        dict(OC_NAMESPACE='b5cfc6-tools', CONFIRM_NAMESPACE='b5cfc6-tools')]:
            with self.subTest(updates=updates), patch.dict(os.environ, updates):
                with self.assertRaises(ValueError):
                    FakeRestore().teardown()

    def test_worker_name_length_is_checked_before_any_teardown_calls(self):
        with patch.dict(os.environ, dict(DEPLOYMENT_TARGET='a' * 26)):
            FakeRestore().validate()
        for length in (27, 31):
            with patch.dict(os.environ, dict(DEPLOYMENT_TARGET='a' * length)):
                runner = FakeRestore()
                with self.assertRaisesRegex(ValueError, 'at most 26'):
                    runner.teardown()
                self.assertEqual(runner.calls, [])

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

    def test_teardown_reruns_refuse_before_cluster_access_or_partial_recovery_deletion(self):
        recovered = [resource('StatefulSet', 'address-change-db-patroni',
                              {'app.kubernetes.io/instance': 'address-change-db'})]
        for attempt in ('2', '3', 'invalid'):
            with self.subTest(attempt=attempt), patch.dict(os.environ, dict(GITHUB_RUN_ATTEMPT=attempt)):
                runner = FakeRestore(recovered, holder='123')
                with self.assertRaisesRegex(ValueError, 'Teardown cannot be rerun'):
                    runner.teardown()
                self.assertEqual(runner.calls, [])
                self.assertEqual(runner.items, recovered)
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / 'outputs'
            env = dict(os.environ, GITHUB_RUN_ATTEMPT='2', GITHUB_OUTPUT=str(output))
            result = subprocess.run(['python3', '.github/scripts/restore-environment.py', 'validate'],
                                    cwd=ROOT, env=env, text=True, capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Teardown cannot be rerun', result.stderr)
            self.assertFalse(output.exists())

    def test_unlabelled_cronjob_jobs_are_guarded_by_owner_uid(self):
        cron = resource('CronJob', 'address-change-test-flat-files', {'app': 'address-change-test'})
        cron['metadata']['uid'] = 'current-cron'
        for status in ({'active': 1}, {}):
            job = resource('Job', 'address-change-test-flat-files-1234', status=status)
            job['metadata'].update(uid='delivery-job', ownerReferences=[{
                'apiVersion': 'batch/v1', 'kind': 'CronJob', 'name': cron['metadata']['name'],
                'uid': 'current-cron', 'controller': True}])
            pod = resource('Pod', 'delivery-pod')
            pod['metadata']['ownerReferences'] = [{'kind': 'Job', 'uid': 'delivery-job'}]
            runner = FakeRestore([cron, job, pod])
            self.assertEqual(len(runner.inventory_owned()), 3)
            with patch.object(module, 'run', side_effect=self.helm), self.assertRaises(ValueError):
                runner.teardown()
            self.assertFalse(any(c[0] == 'delete' for c in runner.calls))
            # A Job with a stale owner's name but different UID is not ours.
            job['metadata']['ownerReferences'][0]['uid'] = 'old-cron'
            self.assertEqual(FakeRestore([cron, job, pod]).inventory_owned(), [cron])

    def test_job_appearing_while_suspending_cronjob_prevents_deletion(self):
        cron = resource('CronJob', 'address-change-test-flat-files', {'app': 'address-change-test'})
        cron['metadata']['uid'] = 'current-cron'
        job = resource('Job', 'new-delivery', status={'active': 1})
        job['metadata']['ownerReferences'] = [{'kind': 'CronJob', 'uid': 'current-cron'}]
        runner = FakeRestore([cron])
        original = runner.oc

        def scheduled_during_patch(*args, **kwargs):
            result = original(*args, **kwargs)
            if args[:2] == ('patch', 'cronjob'):
                runner.items.append(job)
            return result

        with patch.object(runner, 'oc', side_effect=scheduled_during_patch), \
                patch.object(module, 'run', side_effect=self.helm), self.assertRaises(ValueError):
            runner.teardown()
        self.assertFalse(any(c[0] == 'delete' for c in runner.calls))

    def test_labelled_recovery_pods_protect_unlabelled_parent_jobs(self):
        for status in ({'active': 1}, {}):
            job = resource('Job', 'legacy-recovery', status=status)
            job['metadata']['uid'] = 'recovery-job-uid'
            pod = resource('Pod', 'legacy-recovery-pod',
                           {'app.kubernetes.io/instance': 'address-change-db-backup'})
            pod['metadata']['ownerReferences'] = [{'kind': 'Job', 'name': 'legacy-recovery',
                                                   'uid': 'recovery-job-uid', 'controller': True}]
            runner = FakeRestore([job, pod])
            self.assertIn(job, runner.inventory_owned())
            with patch.object(module, 'run', side_effect=self.helm), self.assertRaisesRegex(ValueError, 'Job is still active/pending'):
                runner.teardown()
            self.assertFalse(any(c[0] in ('delete', 'patch') for c in runner.calls))
            # A stale UID must not claim a different Job with the same name.
            pod['metadata']['ownerReferences'][0]['uid'] = 'old-recovery-job'
            self.assertNotIn(job, FakeRestore([job, pod]).inventory_owned())
        job['status'] = {'conditions': [{'type': 'Complete', 'status': 'True'}]}
        pod['metadata']['ownerReferences'][0]['uid'] = 'recovery-job-uid'
        runner = FakeRestore([job, pod])
        with patch.object(module, 'run', side_effect=self.helm):
            runner.teardown()
        self.assertEqual(runner.items, [])
        self.assertIn(('delete', 'Job/legacy-recovery', '--ignore-not-found', '--cascade=foreground',
                       '--wait=true', '--timeout=10m'), runner.calls)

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

    def test_legacy_backup_claims_block_before_deleting_or_uninstalling(self):
        for name in module.LEGACY_BACKUP_CLAIMS:
            runner = FakeRestore([resource('PersistentVolumeClaim', name)])
            with patch.object(module, 'run', side_effect=self.helm) as commands, self.assertRaises(ValueError):
                runner.teardown()
            self.assertFalse(any(c[0] in ('delete', 'patch') for c in runner.calls))
            self.assertFalse(any(c.args[0][0] == 'helm' for c in commands.call_args_list))

    def test_walg_and_other_owned_non_data_claims_are_preserved(self):
        claims = []
        for override in ('', 'renamed-patroni'):
            args = ['helm', 'template', 'address-change-db', 'helm/charts/patroni',
                    '--set', 'vault.enabled=true', '--set', 'vault.role=fixture',
                    '--set', 'vault.databasePath=fixture/data/db', '--set', 'walG.enabled=true',
                    '--set', 'walG.storage=pvc', '--show-only', 'templates/pvc-backups.yaml']
            if override:
                args += ['--set', f'fullnameOverride={override}']
            rendered = subprocess.run(args, cwd=ROOT, text=True, capture_output=True, check=True)
            claims.append(yaml.safe_load(rendered.stdout))
        custom = resource('PersistentVolumeClaim', 'other-owned-backup')
        custom['metadata']['annotations'] = {'meta.helm.sh/release-name': 'address-change-db',
                                              'meta.helm.sh/release-namespace': 'b5cfc6-test'}
        claims.append(custom)
        for claim in claims:
            with self.subTest(name=claim['metadata']['name']):
                runner = FakeRestore([claim])
                with patch.object(module, 'run', side_effect=self.helm) as commands, \
                        self.assertRaisesRegex(ValueError, 'outside standard Patroni data claims'):
                    runner.teardown()
                self.assertFalse(any(c[0] in ('delete', 'patch') for c in runner.calls))
                self.assertFalse(any(c.args[0][0] == 'helm' for c in commands.call_args_list))
                self.assertEqual(runner.items, [claim])

    def test_reviewed_replacement_must_cover_actual_capacity_and_pending_expansion(self):
        for request, capacity in [('1Gi', '2Gi'), ('2Gi', '1Gi')]:
            pvc = resource('PersistentVolumeClaim', 'storage-volume-address-change-db-patroni-0',
                           spec={'storageClassName': 'netapp-block-standard',
                                 'resources': {'requests': {'storage': request}}},
                           status={'capacity': {'storage': capacity}})
            runner = FakeRestore([pvc])
            with patch.object(module, 'run', side_effect=self.helm) as commands, self.assertRaises(ValueError):
                runner.teardown()
            self.assertFalse(any(c[0] in ('delete', 'patch') for c in runner.calls))
            self.assertFalse(any(c.args[0][0] == 'helm' for c in commands.call_args_list))
            plan = runner.replacement_plan()
            plan['spec']['volumeClaimTemplates'][0]['spec']['resources']['requests']['storage'] = '2048Mi'
            with patch.object(runner, 'replacement_plan', return_value=plan):
                runner.validate_replacement_storage([pvc])
            plan['spec']['volumeClaimTemplates'][0]['spec']['storageClassName'] = 'different-class'
            with patch.object(runner, 'replacement_plan', return_value=plan), self.assertRaises(ValueError):
                runner.validate_replacement_storage([pvc])

    def test_storage_quantity_units_and_missing_replacement_plan(self):
        self.assertEqual(module.storage_bytes('1Gi'), module.storage_bytes('1024Mi'))
        self.assertEqual(module.storage_bytes('1G'), module.storage_bytes('1e9'))
        self.assertLess(module.storage_bytes('1G'), module.storage_bytes('1Gi'))
        for invalid in ('', '0', '-1Gi', 'unknown', '1,Gi'):
            with self.assertRaises(ValueError):
                module.storage_bytes(invalid)
        with patch.dict(os.environ, dict(PATRONI_PLAN_FILE='/nonexistent/synthetic-plan.json')):
            with self.assertRaises(ValueError):
                module.Restore().replacement_plan()
        with patch.dict(os.environ, dict(PATRONI_VALUES_FILE='')):
            with self.assertRaisesRegex(ValueError, 'explicitly select'):
                FakeRestore().validate_replacement_storage([])

    def test_rendered_reviewed_replacement_covers_expanded_capacity(self):
        rendered = subprocess.run(['helm', 'template', 'address-change-db', 'helm/charts/patroni',
            '--set', 'vault.enabled=true', '--set', 'vault.role=fixture',
            '--set', 'vault.databasePath=fixture/data/db', '--set', 'persistentVolume.size=2Gi',
            '--show-only', 'templates/statefulset.yaml'], cwd=ROOT, text=True, capture_output=True, check=True)
        plan = yaml.safe_load(rendered.stdout)
        pvc = resource('PersistentVolumeClaim', 'storage-volume-address-change-db-patroni-0',
                       spec={'storageClassName': 'netapp-block-standard',
                             'resources': {'requests': {'storage': '1Gi'}}},
                       status={'capacity': {'storage': '2Gi'}})
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'plan.json'
            path.write_text(json.dumps(plan))
            with patch.dict(os.environ, dict(PATRONI_PLAN_FILE=str(path))):
                module.Restore().validate_replacement_storage([pvc])

    def test_custom_name_override_cannot_bypass_network_policy_preflight(self):
        rendered = subprocess.run(['helm', 'template', 'address-change-db', 'helm/charts/patroni',
            '--set', 'vault.enabled=true', '--set', 'vault.role=fixture',
            '--set', 'vault.databasePath=fixture/data/db', '--set', 'nameOverride=custom',
            '--set', 'fullnameOverride=address-change-db-patroni',
            '--show-only', 'templates/statefulset.yaml'], cwd=ROOT, text=True, capture_output=True, check=True)
        plan = yaml.safe_load(rendered.stdout)
        self.assertEqual(plan['metadata']['name'], 'address-change-db-patroni')
        runner = FakeRestore()
        with patch.object(runner, 'replacement_plan', return_value=plan), \
                patch.object(module, 'run', side_effect=self.helm) as commands, \
                self.assertRaisesRegex(ValueError, 'pod labels'):
            runner.teardown()
        self.assertFalse(any(c[0] in ('delete', 'patch') for c in runner.calls))
        self.assertFalse(any(c.args[0][0] == 'helm' for c in commands.call_args_list))

    def test_plan_and_install_share_the_reviewed_values_file(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            oc = folder / 'oc'
            oc.write_text('''#!/bin/bash
case " $* " in
  *" login "*|*" get lease "*|*" get service "*) exit 0;;
  *" create --dry-run=client "*) cat; exit 0;;
  *) exit 99;;
esac
''')
            helm = folder / 'helm'
            helm.write_text('''#!/bin/bash
printf '%s\\n' "$*" >> "$HELM_CALLS"
case "$1" in
  dependency|install) exit 0;;
  template) printf '{"kind":"StatefulSet"}';;
  *) exit 99;;
esac
''')
            oc.chmod(0o755)
            helm.chmod(0o755)
            env = dict(os.environ, PATH=f'{folder}:{os.environ["PATH"]}', OC_SERVER='https://fixture.invalid',
                       OC_TOKEN='synthetic-test-token', OPERATION='provision-patroni',
                       PATRONI_PLAN_FILE=str(folder / 'plan.json'), HELM_CALLS=str(folder / 'helm-calls'))
            script = ['/bin/bash', '.github/scripts/address-change-database.sh']
            for plan_only in ('true', 'false'):
                result = subprocess.run(script, cwd=ROOT, env=dict(env, PATRONI_PLAN_ONLY=plan_only),
                                        text=True, capture_output=True)
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            lines = (folder / 'helm-calls').read_text().splitlines()
            for prefix in ('template ', 'install '):
                command = next(line for line in lines if line.startswith(prefix))
                self.assertIn('--values helm/charts/patroni/values.yaml', command)
            self.assertEqual(json.loads((folder / 'plan.json').read_text())['kind'], 'StatefulSet')

    def test_waiting_and_queued_deployment_runs_block_teardown(self):
        for status in ('waiting', 'queued', 'pending', 'requested'):
            with self.subTest(status=status):
                runner = FakeRestore()

                def github_runs(args):
                    self.assertEqual(args[0], 'gh')
                    return '999\t.github/workflows/merge.yml\n' if f'status={status}&' in args[3] else ''

                with patch.object(module, 'run', side_effect=github_runs), self.assertRaises(ValueError):
                    runner.teardown()
                self.assertFalse(any(c[0] == 'delete' for c in runner.calls))

    def test_serialized_restore_runs_do_not_block_current_owner(self):
        for status in ('queued', 'pending', 'requested'):
            runner = FakeRestore()

            def github_runs(args):
                if args[0] == 'gh':
                    return '999\t.github/workflows/restore-environment.yml\n' if f'status={status}&' in args[3] else ''
                return '[]'

            with patch.object(module, 'run', side_effect=github_runs):
                runner.teardown()
            self.assertEqual(runner.holder, '123')

    def test_maintenance_lock_is_rechecked_after_deployment_approval(self):
        workflow = yaml.load((ROOT / '.github/workflows/reusable-deploy.yml').read_text(), Loader=yaml.BaseLoader)
        steps = workflow['jobs']['deploy']['steps']
        check = next(i for i, step in enumerate(steps) if 'maintenance lock' in step.get('name', ''))
        deploy = next(i for i, step in enumerate(steps) if step.get('id') == 'deploy')
        self.assertLess(check, deploy)
        script = steps[check]['with']['commands'].replace('${{ github.run_id }}', '123')
        with tempfile.TemporaryDirectory() as directory:
            oc = Path(directory) / 'oc'
            oc.write_text('#!/bin/bash\nprintf "%s" "$TEST_HOLDER"\n')
            oc.chmod(0o755)
            for holder, code in [('', 0), ('123', 0), ('999', 1)]:
                env = dict(os.environ, PATH=f'{directory}:{os.environ["PATH"]}', TEST_HOLDER=holder)
                result = subprocess.run(['/bin/bash', '-ec', script], env=env, capture_output=True)
                self.assertEqual(result.returncode, code)

    def test_recovery_suspends_both_workers_and_ingress_uses_resolved_namespace(self):
        workflow = yaml.load((ROOT / '.github/workflows/reusable-deploy.yml').read_text(), Loader=yaml.BaseLoader)
        parameters = next(item['parameters'] for item in workflow['jobs']['deploy']['strategy']['matrix']['include']
                          if item['name'] == 'backend')
        self.assertIn("-p DATA_PURGE_JOB_SUSPEND=\"${{ inputs.force_suspend_jobs && 'true'", parameters)
        self.assertIn("-p FLAT_FILE_JOB_SUSPEND=\"${{ inputs.force_suspend_jobs && 'true'", parameters)
        steps = workflow['jobs']['database']['steps']
        ingress = next(step for step in steps if step.get('name') == 'Apply disposable database purge ingress')
        self.assertEqual(ingress['with']['oc_namespace'], '${{ inputs.namespace || vars.OC_NAMESPACE }}')

    def test_workflow_only_pr_uses_the_shared_trigger_for_all_dependent_deployment_jobs(self):
        flow = yaml.load((ROOT / '.github/workflows/reusable-deploy.yml').read_text(), Loader=yaml.BaseLoader)
        jobs = flow['jobs']
        self.assertEqual(jobs['init']['outputs']['triggered'], '${{ steps.deploy.outputs.triggered }}')
        init_deploy = next(step for step in jobs['init']['steps'] if step.get('id') == 'deploy')
        self.assertEqual(init_deploy['with']['triggers'], '${{ inputs.triggers }}')
        # When that output is "false", the entire database job (including purge
        # ingress, password checks and migration-reset commands) must be skipped.
        for name in ('database', 'deploy'):
            self.assertIn("needs.init.outputs.triggered == 'true'", jobs[name]['if'])
            self.assertIn('init', jobs[name]['needs'])
        # Application changes still permit TEST/PROD deployment when the
        # disposable database job is intentionally skipped for Patroni.
        self.assertIn("needs.database.result == 'skipped'", jobs['deploy']['if'])
        self.assertEqual(flow['on']['workflow_call']['outputs']['triggered']['value'],
                         '${{ jobs.init.outputs.triggered }}')

    def test_parallel_backups_require_an_explicit_nonoverlapping_destination(self):
        self.assertEqual(module.Restore().backup_destination_prefix(), 'address_change_db_backups')
        with patch.dict(os.environ, dict(OC_NAMESPACE='b5cfc6-recovery-test', DEPLOYMENT_TARGET='test-recovery')):
            for prefix in ('', 'address_change_db_backups', 'address_change_db_backups/recovery'):
                with self.subTest(prefix=prefix), patch.dict(os.environ, dict(BACKUP_PREFIX=prefix)):
                    with self.assertRaises(ValueError):
                        module.Restore().backup_destination_prefix()
            with patch.dict(os.environ, dict(BACKUP_PREFIX='recovery/test')):
                self.assertEqual(module.Restore().backup_destination_prefix(), 'recovery/test')
        with patch.dict(os.environ, dict(DEPLOYMENT_TARGET='test-recovery', S3_PREFIX='archives/test', BACKUP_PREFIX='archives')):
            with self.assertRaises(ValueError):
                module.Restore().backup_destination_prefix()
        for prefix in ('/root', 'root/', 'root//child', 'root/../child', 'root,other=value', 'root\nother'):
            with self.subTest(prefix=prefix), patch.dict(os.environ, dict(BACKUP_PREFIX=prefix)):
                with self.assertRaises(ValueError):
                    module.Restore().backup_destination_prefix()

    def test_validation_exports_destination_prefix_and_refuses_parallel_default(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / 'outputs'
            env = dict(os.environ, OC_NAMESPACE='b5cfc6-recovery-test',
                       CONFIRM_NAMESPACE='b5cfc6-recovery-test', DEPLOYMENT_TARGET='test-recovery',
                       GITHUB_OUTPUT=str(output))
            args = ['python3', '.github/scripts/restore-environment.py', 'validate']
            refused = subprocess.run(args, env=env, cwd=ROOT, text=True, capture_output=True)
            self.assertNotEqual(refused.returncode, 0)
            self.assertFalse(output.exists())
            accepted = subprocess.run(args, env=dict(env, BACKUP_PREFIX='recovery/test'),
                                      cwd=ROOT, text=True, capture_output=True)
            self.assertEqual(accepted.returncode, 0, accepted.stderr)
            self.assertEqual(output.read_text(),
                             'namespace=b5cfc6-recovery-test\ntarget=test-recovery\nbackup_prefix=recovery/test\n')

    def test_verification_failure_keeps_lock_and_scheduled_jobs_stopped(self):
        runner = module.Restore()
        calls = []

        def fake_oc(*args, **kwargs):
            calls.append(args)
            if args[:2] == ('get', 'lease'):
                return json.dumps({'spec': {'holderIdentity': '123'}})
            if args[0] == 'exec' and args[-1] == 'backup':
                return 'BACKUP_UPLOADED=2026-12-01-fresh.sql.gz\n'
            if args[0] == 'exec' and args[-2] == 'verify':
                raise RuntimeError('Synthetic verification failure')
            return ''

        with patch.object(runner, 'oc', side_effect=fake_oc), self.assertRaises(RuntimeError):
            runner.finish()
        self.assertFalse(any(c[0] in ('delete', 'patch') for c in calls))

    def test_finish_verifies_exact_upload_and_requires_filename_before_unlocking(self):
        for uploaded in ('BACKUP_UPLOADED=2026-12-01-fresh.sql.gz\n', '',
                         'BACKUP_UPLOADED=../bad.sql.gz\n'):
            calls = []
            runner = module.Restore()

            def fake_oc(*args, **kwargs):
                calls.append(args)
                if args[:2] == ('get', 'lease'):
                    return json.dumps({'spec': {'holderIdentity': '123'}})
                if args[0] == 'exec' and args[-1] == 'backup':
                    return uploaded
                return ''

            with patch.object(runner, 'oc', side_effect=fake_oc):
                if uploaded.startswith('BACKUP_UPLOADED=2026'):
                    # Backup-only retry after a later-stage failure remains safe.
                    with patch.dict(os.environ, dict(GITHUB_RUN_ATTEMPT='2', RESUME_SCHEDULED_JOBS='true')):
                        runner.finish()
                    verify = next(c for c in calls if c[0] == 'exec' and c[-2] == 'verify')
                    self.assertEqual(verify[-1], '2026-12-01-fresh.sql.gz')
                    self.assertTrue(any(c[:2] == ('delete', 'lease') for c in calls))
                    resumed = [c[2] for c in calls if c[:2] == ('patch', 'cronjob')]
                    self.assertEqual(resumed, ['address-change-test-flat-files'])
                else:
                    with self.assertRaises(ValueError):
                        runner.finish()
                    self.assertFalse(any(c[0] == 'delete' for c in calls))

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
        jobs = flow['jobs']
        steps = jobs['teardown']['steps']
        inspect = next(i for i, s in enumerate(steps) if s.get('id') == 'archive')
        teardown = next(i for i, s in enumerate(steps) if s.get('run', '').endswith('teardown'))
        plan = next(i for i, s in enumerate(steps) if s.get('env', {}).get('PATRONI_PLAN_ONLY') == 'true')
        self.assertLess(inspect, teardown)
        self.assertLess(plan, teardown)
        self.assertEqual(jobs['rebuild']['needs'], ['teardown'])
        self.assertEqual(jobs['bootstrap']['needs'], ['teardown', 'rebuild'])
        self.assertEqual(jobs['recover']['needs'], ['teardown', 'bootstrap'])
        for job, operation in [('rebuild', 'provision-patroni'), ('bootstrap', 'bootstrap'), ('recover', 'recover')]:
            self.assertEqual(jobs[job]['uses'], './.github/workflows/address-change-database.yml')
            self.assertEqual(jobs[job]['with']['operation'], operation)
            self.assertEqual(jobs[job]['with']['namespace'], '${{ needs.teardown.outputs.namespace }}')
        self.assertEqual(jobs['rebuild']['with']['patroni_values_file'], '${{ inputs.patroni_values_file }}')
        self.assertEqual(jobs['teardown']['env']['PATRONI_VALUES_FILE'], '${{ inputs.patroni_values_file }}')
        self.assertEqual(jobs['recover']['with']['recovery_archive'], '${{ needs.teardown.outputs.archive }}')
        self.assertEqual(jobs['recover']['with']['recovery_database'], 'address_change')
        self.assertEqual(jobs['recover']['with']['recovery_mode'], 'existing-empty')
        self.assertEqual(jobs['application']['needs'], ['teardown', 'recover'])
        self.assertEqual(jobs['application']['with']['force_suspend_jobs'], 'true')
        self.assertEqual(jobs['backup']['needs'], ['teardown', 'application'])
        self.assertEqual(jobs['teardown']['env']['S3_PREFIX'], '${{ vars.S3_PREFIX }}')
        self.assertEqual(jobs['backup']['env']['S3_PREFIX'], '${{ needs.teardown.outputs.backup_prefix }}')
        self.assertEqual(set(jobs['result']['needs']), set(jobs) - {'result'})
        self.assertEqual(flow['on']['workflow_dispatch']['inputs']['resume_scheduled_jobs']['default'], 'false')


if __name__ == '__main__':
    unittest.main()
