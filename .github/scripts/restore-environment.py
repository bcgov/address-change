#!/usr/bin/env python3
"""Namespace-scoped Address Change reset. Never deletes namespaces or cluster PVs."""
import json
import os
import re
import subprocess
import sys

LEASE = 'address-change-restore-environment'
RELEASES = ('address-change-db-backup', 'address-change-db-bootstrap', 'address-change-db')
KINDS = ('deployments,statefulsets,daemonsets,cronjobs,jobs,pods,replicasets,'
         'replicationcontrollers,services,endpoints,endpointslices,routes,configmaps,networkpolicies,'
         'poddisruptionbudgets,persistentvolumeclaims,horizontalpodautoscalers,roles,rolebindings')
LEGACY_CONFIG = {'address-change-db-config', 'address-change-db-leader',
                 'address-change-db-backup-restore-diagnostics', 'address-change-db-backup-restore-fixed'}


def run(args, payload=None):
    result = subprocess.run(args, input=json.dumps(payload) if payload else None,
                            text=True, capture_output=True)
    if result.returncode:
        # Do not echo serialized manifests, arbitrary server errors, or credentials.
        raise RuntimeError(f'{args[0]} {args[1]} failed; inspect resource status before continuing')
    return result.stdout


class Restore:
    def __init__(self):
        self.namespace = os.environ['OC_NAMESPACE']
        self.environment = os.environ['TARGET_ENV']
        self.target = os.environ.get('DEPLOYMENT_TARGET') or self.environment
        self.owner = os.environ.get('GITHUB_RUN_ID', '')
        self.confirmation = os.environ.get('CONFIRM_NAMESPACE', '')

    def validate(self):
        if self.environment not in ('test', 'prod'):
            raise ValueError('Only test and prod GitHub environments are supported')
        if not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', self.namespace):
            raise ValueError('Invalid target namespace')
        if (self.namespace == 'default' or self.namespace.startswith(('kube-', 'openshift-'))
                or re.search(r'-(tools|dev)(?:-|$)', self.namespace)):
            raise ValueError('Refusing a platform/tools namespace')
        other = 'prod' if self.environment == 'test' else 'test'
        if re.search(rf'-{other}(?:-|$)', self.namespace):
            raise ValueError('Namespace conflicts with the selected GitHub environment')
        if self.confirmation != self.namespace:
            raise ValueError('confirm_namespace must exactly match the resolved target namespace')
        if not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,30}', self.target):
            raise ValueError('Invalid deployment target/route suffix')
        if not re.fullmatch(r'[0-9]+', self.owner):
            raise ValueError('A GitHub run ID is required for maintenance ownership')
        if not re.fullmatch(r'[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}', os.environ.get('IMAGE_TAG', '')):
            raise ValueError('Supply an existing container image tag')

    def oc(self, *args, payload=None):
        return run(['oc', '-n', self.namespace, *args], payload)

    def lease(self):
        value = self.oc('get', 'lease', LEASE, '--ignore-not-found', '-o', 'json')
        return json.loads(value) if value.strip() else None

    def acquire(self):
        lease = self.lease()
        if lease:
            if lease.get('spec', {}).get('holderIdentity') != self.owner:
                raise ValueError('Another recovery owns the maintenance lock; do not steal it')
            return
        self.oc('create', '-f', '-', payload={
            'apiVersion': 'coordination.k8s.io/v1', 'kind': 'Lease',
            'metadata': {'name': LEASE}, 'spec': {'holderIdentity': self.owner}})

    def owned(self, item):
        meta = item['metadata']
        labels = meta.get('labels', {})
        annotations = meta.get('annotations', {})
        kind, name = item['kind'], meta['name']
        if labels.get('app') == f'address-change-{self.target}':
            return True
        if labels.get('app.kubernetes.io/instance') in RELEASES:
            return True
        if (annotations.get('meta.helm.sh/release-name') in RELEASES and
                annotations.get('meta.helm.sh/release-namespace') == self.namespace):
            return True
        if kind == 'ConfigMap' and name in LEGACY_CONFIG:
            return True
        if kind == 'Endpoints' and name in ('address-change-db', 'address-change-db-config', 'address-change-db-leader'):
            return True
        if kind == 'PersistentVolumeClaim':
            return bool(re.fullmatch(r'storage-volume-address-change-db-patroni-[0-9]+', name)
                        or name in ('address-change-db-backup-backup-pvc',
                                    'address-change-db-backup-verification-pvc'))
        return False

    def inventory(self):
        return json.loads(self.oc('get', KINDS, '-o', 'json'))['items']

    def select_owned(self, items):
        # CronJob jobTemplate labels are not inherited from pod-template labels.
        # Follow UID references so existing unlabelled Jobs (and their pods) are
        # guarded too; matching a reused parent name would be unsafe.
        selected = [item for item in items if self.owned(item)]
        while True:
            uids = {item['metadata']['uid'] for item in selected if item['metadata'].get('uid')}
            children = [item for item in items if item not in selected and any(
                ref.get('uid') in uids for ref in item['metadata'].get('ownerReferences', []))]
            if not children:
                return selected
            selected.extend(children)

    def plan(self, announce=True):
        items = self.inventory()
        for item in items:
            app = item['metadata'].get('labels', {}).get('app', '')
            if app.startswith('address-change-') and app != f'address-change-{self.target}':
                raise ValueError('Another Address Change target is present; check deployment_target')
        owned = self.select_owned(items)
        claims = {x['metadata']['name'] for x in owned if x['kind'] == 'PersistentVolumeClaim'}
        for item in items:
            if item['kind'] == 'Pod' and item not in owned:
                refs = {v.get('persistentVolumeClaim', {}).get('claimName')
                        for v in item.get('spec', {}).get('volumes', [])}
                if claims & refs:
                    raise ValueError('An unrelated pod uses a selected PVC; refusing teardown')
            if item in owned and item['kind'] == 'Job':
                terminal = any(c.get('status') == 'True' and c.get('type') in ('Complete', 'Failed')
                               for c in item.get('status', {}).get('conditions', []))
                if not terminal:
                    raise ValueError('An Address Change Job is still active/pending; wait before reset')
        if announce:
            print(f'Target namespace: {self.namespace}; application: address-change-{self.target}', flush=True)
            print('ALL databases on the selected Patroni PVCs will be erased. Only the Address Change archive is restored.', flush=True)
            for item in owned:
                print(f"  {item['kind']}/{item['metadata']['name']}", flush=True)
        return owned

    def delete(self, items, kinds):
        for item in items:
            if item['kind'] in kinds:
                self.oc('delete', f"{item['kind']}/{item['metadata']['name']}",
                        '--ignore-not-found', '--cascade=foreground', '--wait=true', '--timeout=10m')

    def teardown(self):
        self.validate()
        self.acquire()
        # Once locked, new workflows refuse to start. Also reject workflows
        # already running before the lock was acquired, rather than racing them.
        repository = os.environ['GITHUB_REPOSITORY']
        deployment_paths = {'.github/workflows/merge.yml', '.github/workflows/release.yml',
                            '.github/workflows/address-change-database.yml',
                            '.github/workflows/restore-environment.yml'}
        for status in ('in_progress', 'waiting', 'queued', 'pending', 'requested'):
            active = run(['gh', 'api', '--paginate',
                          f'repos/{repository}/actions/runs?status={status}&per_page=100',
                          '--jq', '.workflow_runs[] | [.id, .path] | @tsv'])
            for line in active.splitlines():
                identifier, path = line.split('\t', 1)
                if identifier != self.owner and path.split('@')[0] in deployment_paths:
                    raise ValueError(f'Another deployment/database run is {status}: {identifier}')
        items = self.plan()
        # Stop new scheduled deliveries and re-read Jobs before foreground
        # deletion can cascade through their CronJob owner references.
        for item in items:
            if item['kind'] == 'CronJob':
                self.oc('patch', 'cronjob', item['metadata']['name'],
                        '--type=merge', '-p', '{"spec":{"suspend":true}}')
        items = self.plan(announce=False)
        self.delete(items, {'HorizontalPodAutoscaler'})
        self.delete(items, {'CronJob', 'Deployment', 'DaemonSet'})
        self.delete(items, {'Job'})
        releases = json.loads(run(['helm', 'list', '--all', '-n', self.namespace, '-o', 'json']))
        present = {r['name'] for r in releases}
        for name in RELEASES:
            if name in present:
                run(['helm', 'uninstall', name, '-n', self.namespace, '--no-hooks',
                     '--wait', '--timeout', '10m'])
        self.delete(self.inventory_owned(), {'StatefulSet', 'ReplicaSet', 'ReplicationController', 'Pod'})
        if any(x['kind'] == 'Pod' for x in self.inventory_owned()):
            raise ValueError('Application/database pods remain; refusing PVC removal')
        remaining = self.inventory_owned()
        self.delete(remaining, {x['kind'] for x in remaining if x['kind'] != 'PersistentVolumeClaim'})
        self.delete(self.inventory_owned(), {'PersistentVolumeClaim'})
        if self.inventory_owned():
            raise ValueError('Owned resources remain/reappeared; stop competing deployment automation')
        print('Address Change teardown completed; platform resources and Vault access retained.', flush=True)

    def inventory_owned(self):
        return self.select_owned(self.inventory())

    def backup_destination_prefix(self):
        source = os.environ.get('S3_PREFIX') or 'address_change_db_backups'
        supplied = os.environ.get('BACKUP_PREFIX', '')
        destination = supplied or source
        # Canonical prefixes make overlap checks meaningful and avoid Helm's
        # --set-string metacharacters. Require a separate archive lineage when
        # another namespace/target can continue writing to the source location.
        for prefix in (source, destination):
            if (not re.fullmatch(r'[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*', prefix)
                    or any(part in ('.', '..') for part in prefix.split('/'))):
                raise ValueError('Use a canonical S3 prefix with non-empty path segments')
        configured = os.environ.get('CONFIGURED_NAMESPACE', self.namespace)
        if not configured:
            raise ValueError('The selected GitHub environment must define OC_NAMESPACE')
        parallel = self.namespace != configured or self.target != self.environment
        overlap = (source == destination or source.startswith(destination + '/')
                   or destination.startswith(source + '/'))
        if parallel and (not supplied or overlap):
            raise ValueError('Alternate namespaces/targets require an isolated backup_prefix outside the source prefix')
        return destination

    def finish(self):
        self.validate()
        if (self.lease() or {}).get('spec', {}).get('holderIdentity') != self.owner:
            raise ValueError('Maintenance lock is not owned by this workflow')
        for name in (f'address-change-{self.target}-backend', f'address-change-{self.target}-frontend',
                     'address-change-db-backup-s3'):
            self.oc('rollout', 'status', f'deployment/{name}', '--timeout=15m')
        for operation in ('backup', 'verify'):
            self.oc('exec', 'deployment/address-change-db-backup-s3', '-c', 'backup-storage', '--',
                    'flock', '-n', '/backups/.operation.lock', '/bin/bash', '/ac-backup/s3-operations.sh', operation)
            print(f'Post-recovery {operation} succeeded.', flush=True)
        if os.environ.get('RESUME_SCHEDULED_JOBS') == 'true':
            self.oc('patch', 'cronjob', f'address-change-{self.target}-flat-files',
                    '--type=merge', '-p', '{"spec":{"suspend":false}}')
        self.oc('delete', 'lease', LEASE, '--wait=true')
        print('Application rollouts, new backup, and verification succeeded; maintenance lock released.', flush=True)


if __name__ == '__main__':
    try:
        restore = Restore()
        restore.validate()
        command = sys.argv[1]
        if command == 'validate':
            backup_prefix = restore.backup_destination_prefix()
            with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
                output.write(f'namespace={restore.namespace}\ntarget={restore.target}\nbackup_prefix={backup_prefix}\n')
        elif command == 'teardown':
            restore.teardown()
        elif command == 'finish':
            restore.finish()
        else:
            raise ValueError('Unknown restore-environment stage')
    except (ValueError, KeyError, RuntimeError) as error:
        print(f'::error::{error}', file=sys.stderr)
        sys.exit(1)
