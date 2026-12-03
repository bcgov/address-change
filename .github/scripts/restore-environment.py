#!/usr/bin/env python3
"""Namespace-scoped Address Change reset. Never deletes namespaces or cluster PVs."""
import json
import os
import re
import subprocess
import sys
import time
from decimal import Decimal
from pathlib import Path

LEASE = 'address-change-restore-environment'
RELEASES = ('address-change-db-backup', 'address-change-db-bootstrap', 'address-change-db')
KINDS = ('deployments,statefulsets,daemonsets,cronjobs,jobs,pods,replicasets,'
         'replicationcontrollers,services,endpoints,endpointslices,routes,configmaps,networkpolicies,'
         'poddisruptionbudgets,persistentvolumeclaims,horizontalpodautoscalers,roles,rolebindings')
LEGACY_CONFIG = {'address-change-db-config', 'address-change-db-leader',
                 'address-change-db-backup-restore-diagnostics', 'address-change-db-backup-restore-fixed'}
LEGACY_BACKUP_CLAIMS = {'address-change-db-backup-backup-pvc',
                        'address-change-db-backup-verification-pvc'}
TEARDOWN_ROOT_KINDS = {'Deployment', 'StatefulSet', 'DaemonSet', 'CronJob', 'Job',
                       'Service', 'Route', 'ConfigMap', 'NetworkPolicy',
                       'PodDisruptionBudget', 'PersistentVolumeClaim',
                       'HorizontalPodAutoscaler', 'Role', 'RoleBinding'}
LEGACY_DCS_ENDPOINTS = {'address-change-db', 'address-change-db-config', 'address-change-db-leader'}


def storage_bytes(value):
    match = re.fullmatch(r'([0-9]+(?:[.][0-9]+)?)([eE][+-]?[0-9]+|[A-Za-z]+)?', str(value))
    if not match:
        raise ValueError('Invalid reviewed or existing PVC storage quantity')
    number, suffix = Decimal(match[1]), match[2] or ''
    units = {'': 1, 'n': Decimal('1e-9'), 'u': Decimal('1e-6'), 'm': Decimal('1e-3')}
    units.update({unit: Decimal(1000) ** (i + 1) for i, unit in enumerate('kMGTPE')})
    units.update({unit + 'i': Decimal(1024) ** (i + 1) for i, unit in enumerate('KMGTPE')})
    if suffix in units:
        size = number * units[suffix]
    elif re.fullmatch(r'[eE][+-]?[0-9]+', suffix):
        size = number * Decimal(10) ** int(suffix[1:])
    else:
        raise ValueError('Unknown PVC storage quantity unit')
    if size <= 0:
        raise ValueError('PVC storage must be positive')
    return size


def command_description(args):
    if args[:2] == ['oc', '-n'] and len(args) >= 4:
        description = f'oc {args[3]}'
        for arg in args[4:6]:
            if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9.,_/-]*', arg):
                break
            description += f' {arg}'
        return f'{description} (namespace {args[2]})'
    return ' '.join(args[:2])


def transient_api_error(stderr):
    if 'timed out waiting for the condition' in stderr.lower():
        return False  # A stuck resource needs inspection, not repeated deletion.
    return bool(re.search(
        r'Unable to connect to the server|i/o timeout|TLS handshake timeout|'
        r'connection (?:refused|reset)|client connection lost|unexpected EOF|'
        r'^error: EOF|Error from server \((?:ServiceUnavailable|ServerTimeout|Timeout|TooManyRequests)\)',
        stderr, re.IGNORECASE | re.MULTILINE))


def run(args, payload=None):
    description = command_description(args)
    # Only the teardown's name-based, ignore-not-found deletions are retried.
    # Never automatically replay Helm provisioning, SQL restore, or other writes.
    retry_delete = (args[:2] == ['oc', '-n'] and len(args) >= 5
                    and args[3] == 'delete' and '--ignore-not-found' in args)
    limit = 3 if retry_delete else 1
    for attempt in range(limit):
        result = subprocess.run(args, input=json.dumps(payload) if payload else None,
                                text=True, capture_output=True)
        if result.returncode == 0:
            return result.stdout
        if attempt + 1 == limit or not transient_api_error(result.stderr):
            break
        print(f'Transient API error: {description}; retrying ({attempt + 2}/{limit}).', flush=True)
        time.sleep(2 ** (attempt + 1))
    if result.returncode:
        # Do not echo serialized manifests, arbitrary server errors, or credentials.
        flag = re.search(r'^Error: unknown flag: (--[A-Za-z0-9-]+)$', result.stderr, re.MULTILINE)
        if flag:
            raise RuntimeError(f'{description} failed: unsupported CLI flag {flag[1]}')
        reason = 'inspect resource status before continuing'
        server = re.search(r'Error from server \(([A-Za-z]+)\)', result.stderr)
        known = {'Forbidden', 'Unauthorized', 'NotFound', 'Conflict', 'TooManyRequests',
                 'Timeout', 'ServerTimeout', 'ServiceUnavailable', 'BadRequest', 'Invalid',
                 'InternalError', 'AlreadyExists', 'Gone', 'MethodNotAllowed'}
        if server and server[1] in known:
            reason = f'Kubernetes API reported {server[1]}'
        elif transient_api_error(result.stderr):
            reason = 'Kubernetes API connection failed'
        elif 'timed out waiting for the condition' in result.stderr.lower():
            reason = 'resource deletion wait timed out'
        raise RuntimeError(f'{description} failed (exit {result.returncode}; {reason})')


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
        # Both scheduled worker names add 26 characters around this suffix;
        # Kubernetes limits CronJob names to 52 characters.
        if not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,25}', self.target):
            raise ValueError('Deployment target/route suffix must be valid and at most 26 characters')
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

    def teardown_root(self, item):
        # Delete what our manifests create; let Kubernetes remove dependents.
        # Patroni DCS Endpoints are application state, not Service endpoints.
        if item['kind'] == 'Endpoints':
            return item['metadata']['name'] in LEGACY_DCS_ENDPOINTS
        if item['kind'] == 'Job' and any(ref.get('kind') == 'CronJob'
                                       for ref in item['metadata'].get('ownerReferences', [])):
            return False
        return item['kind'] in TEARDOWN_ROOT_KINDS

    def select_owned(self, items):
        # CronJob jobTemplate labels are not inherited from pod-template labels.
        # Follow UID references so existing unlabelled Jobs (and their pods) are
        # guarded too; matching a reused parent name would be unsafe.
        selected = [item for item in items if self.owned(item)]
        while True:
            uids = {item['metadata']['uid'] for item in selected if item['metadata'].get('uid')}
            # Earlier recovery charts labelled pods but not their parent Job.
            # Include only UID-matched Job parents so the active-Job refusal
            # check protects those recoveries and teardown removes the controller.
            parent_jobs = {ref['uid'] for item in selected if item['kind'] == 'Pod'
                           for ref in item['metadata'].get('ownerReferences', [])
                           if ref.get('kind') == 'Job' and ref.get('uid')}
            children = [item for item in items if item not in selected and any(
                ref.get('uid') in uids for ref in item['metadata'].get('ownerReferences', []))]
            parents = [item for item in items if item not in selected and item not in children
                       and item['kind'] == 'Job' and item['metadata'].get('uid') in parent_jobs]
            if not children and not parents:
                return selected
            selected.extend(children + parents)

    def replacement_plan(self):
        try:
            return json.loads(Path(os.environ['PATRONI_PLAN_FILE']).read_text())
        except (OSError, KeyError, json.JSONDecodeError):
            raise ValueError('Render the reviewed Patroni replacement plan before teardown') from None

    def validate_replacement_storage(self, items):
        plan = self.replacement_plan()
        if plan.get('kind') != 'StatefulSet' or plan.get('metadata', {}).get('name') != 'address-change-db-patroni':
            raise ValueError('Replacement plan must provision the standard Patroni StatefulSet')
        labels = plan.get('spec', {}).get('template', {}).get('metadata', {}).get('labels', {})
        expected = {'app.kubernetes.io/name': 'patroni', 'app.kubernetes.io/instance': 'address-change-db'}
        if any(labels.get(key) != value for key, value in expected.items()):
            raise ValueError('Replacement Patroni pod labels must match the bootstrap and backup NetworkPolicy selectors')
        replicas = plan.get('spec', {}).get('replicas')
        if not isinstance(replicas, int) or replicas < 1:
            raise ValueError('Replacement Patroni requires a positive replica count')
        claims = plan.get('spec', {}).get('volumeClaimTemplates', [])
        if len(claims) != 1 or claims[0].get('metadata', {}).get('name') != 'storage-volume':
            raise ValueError('Replacement Patroni requires its persistent data volume')
        claim = claims[0]['spec']
        requested = claim.get('resources', {}).get('requests', {}).get('storage', '')
        replacement_size = storage_bytes(requested)
        existing = [item for item in items if item['kind'] == 'PersistentVolumeClaim' and re.fullmatch(
            r'storage-volume-address-change-db-patroni-[0-9]+', item['metadata']['name'])]
        if not existing and not os.environ.get('PATRONI_VALUES_FILE'):
            raise ValueError('No existing data PVCs to size against; explicitly select a reviewed patroni_values_file')
        for item in existing:
            spec = item.get('spec', {})
            sizes = [spec.get('resources', {}).get('requests', {}).get('storage'),
                     item.get('status', {}).get('capacity', {}).get('storage')]
            actual = [storage_bytes(size) for size in sizes if size is not None]
            if not actual or replacement_size < max(actual):
                raise ValueError('Reviewed Patroni replacement storage is smaller than an existing PVC request/capacity')
            if claim.get('storageClassName') != spec.get('storageClassName'):
                raise ValueError('Reviewed Patroni replacement storage class differs from existing PVCs')
        print(f'Reviewed Patroni replacement storage: {requested} per data PVC.', flush=True)

    def plan(self, announce=True):
        items = self.inventory()
        if any(item['kind'] == 'PersistentVolumeClaim' and item['metadata']['name'] in LEGACY_BACKUP_CLAIMS
               for item in items):
            raise ValueError('Preserve legacy backup/verification PVC archives and remove those claims manually before reset')
        owned = self.select_owned(items)
        if any(item['kind'] == 'PersistentVolumeClaim' and not re.fullmatch(
                r'storage-volume-address-change-db-patroni-[0-9]+', item['metadata']['name']) for item in owned):
            raise ValueError('Preserve and manually remove owned PVCs outside standard Patroni data claims before reset (including WAL-G backups)')
        self.validate_replacement_storage(items)
        for item in items:
            app = item['metadata'].get('labels', {}).get('app', '')
            if app.startswith('address-change-') and app != f'address-change-{self.target}':
                raise ValueError('Another Address Change target is present; check deployment_target')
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
                if self.teardown_root(item):
                    print(f"  {item['kind']}/{item['metadata']['name']}", flush=True)
        return [item for item in owned if self.teardown_root(item)]

    def delete(self, items, kinds):
        for item in items:
            if item['kind'] in kinds and self.teardown_root(item):
                resource = f"{item['kind']}/{item['metadata']['name']}"
                print(f'Deleting {resource} in {self.namespace} ...', flush=True)
                self.oc('delete', resource,
                        '--ignore-not-found', '--cascade=foreground', '--wait=true', '--timeout=10m')
                print(f'Deleted {resource}.', flush=True)

    def wait_for_owned_pods(self):
        deadline = time.monotonic() + 600
        while any(item['kind'] == 'Pod' for item in self.inventory_owned()):
            if time.monotonic() >= deadline:
                raise ValueError('Owned pods remain after controller deletion; inspect controllers/finalizers before removing PVCs')
            print('Waiting for Kubernetes to remove owned Pods before PVC cleanup ...', flush=True)
            time.sleep(5)

    def require_initial_teardown_attempt(self):
        if os.environ.get('GITHUB_RUN_ATTEMPT', '1') != '1':
            raise ValueError('Teardown cannot be rerun. Resume failed recovery jobs, or review state and start a new explicitly confirmed reset')

    def teardown(self):
        self.validate()
        self.require_initial_teardown_attempt()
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
                path = path.split('@')[0]
                # A restore that has not started cannot write to the namespace;
                # the workflow concurrency group serializes it behind this run.
                # Keep rejecting waiting approvals and all other deployment paths.
                if path == '.github/workflows/restore-environment.yml' and status in ('queued', 'pending', 'requested'):
                    continue
                if identifier != self.owner and path in deployment_paths:
                    raise ValueError(f'Another deployment/database run is {status}: {identifier}')
        items = self.plan()
        # Helm 4 lists all statuses by default and no longer accepts --all.
        # Check release access/CLI compatibility before stopping any workloads.
        releases = json.loads(run(['helm', 'list', '-n', self.namespace, '-o', 'json']))
        present = {r['name'] for r in releases}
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
        for name in RELEASES:
            if name in present:
                run(['helm', 'uninstall', name, '-n', self.namespace, '--no-hooks',
                     '--wait', '--timeout', '10m'])
        self.delete(self.inventory_owned(), {'StatefulSet'})
        self.wait_for_owned_pods()
        remaining = [item for item in self.inventory_owned() if self.teardown_root(item)]
        self.delete(remaining, {x['kind'] for x in remaining if x['kind'] != 'PersistentVolumeClaim'})
        self.delete(self.inventory_owned(), {'PersistentVolumeClaim'})
        if any(self.teardown_root(item) for item in self.inventory_owned()):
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
        command = ('exec', 'deployment/address-change-db-backup-s3', '-c', 'backup-storage', '--',
                   'flock', '-n', '/backups/.operation.lock', '/bin/bash', '/ac-backup/s3-operations.sh')
        uploaded = self.oc(*command, 'backup')
        archives = re.findall(r'^BACKUP_UPLOADED=([A-Za-z0-9][A-Za-z0-9_.-]*[.]sql[.]gz)$', uploaded, re.MULTILINE)
        if len(archives) != 1:
            raise ValueError('Backup did not report exactly one uploaded archive; maintenance lock retained')
        archive = archives[0]
        print(f'Post-recovery backup uploaded: {archive}', flush=True)
        self.oc(*command, 'verify', archive)
        print(f'Post-recovery verification succeeded: {archive}', flush=True)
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
            # This CLI stage belongs to the destructive teardown job. Refuse
            # reruns before archive inspection or any use of deployment credentials.
            restore.require_initial_teardown_attempt()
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
