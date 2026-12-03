# Destroy and restore an Address Change environment

**Actions → Restore environment** rebuilds the TEST or PROD Address Change stack.
It deletes the selected application's resources and **all data on its Patroni
PVCs**, then restores the `address_change` schema from S3. Other databases on
that cluster are not recovered. Use separate-database recovery for an incident
where the damaged database must survive for investigation.

## Before starting

1. Select a reviewed workflow revision and an existing, compatible application
   image tag available for **backend, frontend, and migrations**. Prefer a release
   tag that will not be moved. This workflow deploys images; it does not build them.
2. Stop competing deployments, manual database operations, and external GitOps
   reconciliation. Retire the old `loc-tools` workflow. The maintenance lock
   coordinates this repository's updated workflows only.
3. Ensure the destination namespace already exists with sufficient CPU, memory,
   storage quota, the chart's storage classes, Vault injection, and network access
   to Vault, S3, the registry, and the cluster API. This does not create a namespace
   or recover platform services.
4. Ensure `OC_TOKEN` can manage workloads, Helm releases, PVCs, Leases, and
   namespace RBAC, including the Patroni Role/RoleBinding. Ensure the Vault service
   account exists, its Vault role permits authentication from the destination
   namespace, and it can pull application images where required.
5. Prepare the existing [GitHub settings](OPERATIONS.md#github-settings), including
   `OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_JWKS_URI`, `OIDC_SUBMISSION_SCOPE`, and
   `ENCRYPTION_KEY_ID`. Preserve the original encryption keys in Vault so restored
   drafts and encrypted credentials remain readable.
6. Choose an exact known-good archive for corruption recovery. Blank archive means
   the latest available filename, not a judgment that its data is correct. Preserve
   that object against expiry or deletion while recovery is running.
7. Preserve and migrate any legacy `address-change-db-backup-backup-pvc` or
   `address-change-db-backup-verification-pvc` archives before removing those
   claims manually. The workflow refuses teardown while either claim exists,
   even if an S3 backup is available; one archive does not preserve that history.
   This also applies to WAL-G backup PVCs (including renamed claims) and any other
   owned PVC outside the standard numbered Patroni data-claim names.
8. Review replacement Patroni Helm configuration, especially storage and resource
   requirements. A checked-in `patroni_values_file` can override chart defaults.
   Before deletion, the rendered StatefulSet's data volume must be at least every
   existing Patroni PVC's requested **and actual** capacity, with the same storage
   class. Expanded PVCs must be represented in the reviewed file. If there are no
   surviving data PVCs, explicitly selecting a reviewed values file is required;
   the workflow cannot infer the lost database's required capacity from gzip size.

## Run the workflow

Open **Actions → Restore environment → Run workflow**.

| Input | Value |
| --- | --- |
| `environment` | `test` or `prod`; supplies GitHub settings and approval rules |
| `namespace` | Blank uses that environment's `OC_NAMESPACE` |
| `deployment_target` | Blank uses `test`/`prod`; changes application names and route suffix |
| `image_tag` | Existing tag shared by all three application images |
| `recovery_archive` | Exact `.sql.gz` filename within `S3_PREFIX`; blank selects latest before teardown |
| `backup_prefix` | New backups' destination prefix; blank keeps `S3_PREFIX` for an in-place rebuild. Required and non-overlapping with the source for another namespace or application target |
| `patroni_values_file` | Reviewed, tracked YAML file under `helm/`; blank uses chart defaults only when existing PVCs provide a capacity baseline |
| `confirm_namespace` | Type the exact resolved namespace to acknowledge destruction |
| `resume_scheduled_jobs` | Default false; enable only when recovered flat-file deliveries should resume |

Custom `deployment_target` values must be at most **26 characters**, leaving room
for the generated CronJob names. The Patroni preflight also checks the pod labels
required by the bootstrap and backup NetworkPolicies; changing `nameOverride`
while keeping the standard StatefulSet name does not bypass that check.

Example from the repository (replace the image tag):

```sh
gh workflow run restore-environment.yml --ref main \
  -f environment=test \
  -f confirm_namespace=b5cfc6-test \
  -f image_tag=YOUR_EXISTING_TAG
```

The workflow performs these stages in order:

1. Validate destination, required application variables, and the three images.
2. Run a temporary Job to check Vault fields, select/download the archive, test
   gzip integrity, and confirm it contains Address Change table definitions.
   Pin the selected filename for the remaining stages. This is a structural check;
   it does not prove the backup is semantically sound.
3. Render the reviewed Patroni configuration without creating it. Acquire the
   namespace's maintenance Lease, validate replacement storage, and reject nonterminal deployment/database
   workflows (including approval-waiting and queued runs), print the deletion scope,
   verify Helm release listing before changing workloads, suspend CronJobs,
   recheck their Jobs, stop writers, and delete owned resources.
   Remove the three database Helm releases and delete Patroni PVCs last.
4. Provision Patroni, bootstrap credentials/grants from Vault, and restore into
   the empty `address_change` database with `existing-empty` mode. These are three
   separate jobs, each calling the reusable database operations workflow after
   the dedicated teardown job succeeds.
5. Call the existing reusable application deployment. Flyway runs against the
   restored database. Keep both scheduled flat-file deliveries and the retention
   data-purge CronJob suspended.
6. Deploy database backups, check all three deployments, create a fresh S3 backup,
   and verify **that exact uploaded archive** by restoring locally in the backup
   container. A different later-dated archive cannot satisfy this check. Optionally enable
   flat-file deliveries, then release the maintenance Lease.

After success, check application login and a known restored draft. Confirm routes,
scheduled deliveries, and backup schedules are appropriate before reopening access.
The `resume_scheduled_jobs` input resumes flat-file deliveries only. It does not
resume retention deletion. Review the recovered records and the purge job's S3
bucket before deliberately resuming `address-change-<target>-data-purge`:

```sh
oc -n b5cfc6-test patch cronjob address-change-test-data-purge \
  --type=merge -p '{"spec":{"suspend":false}}'
```

The optional GitHub environment variable `DATA_PURGE_JOB_SUSPEND=true` keeps
retention paused across subsequent normal application deployments too. Change it
to `false` only when approved; normal deployments otherwise default to enabling
retention, while recovery always forces suspension regardless of that variable.
The workflow summary records the destination, archive, backup destination prefix,
and result. The application deployment rechecks the Lease after its environment
approval, immediately before applying either component's resources.

## Deletion boundary

Deletion is restricted to the selected `app: address-change-<target>` label,
the `address-change-db`, `address-change-db-bootstrap`, and
`address-change-db-backup` Helm releases, and explicit legacy Patroni/backup
ConfigMaps, DCS Endpoints, and PVC names. The workflow refuses another Address Change app target,
active/pending Address Change Jobs, or unrelated pods using selected PVCs. UID-based
owner references include CronJob-generated Jobs and pods even when they have no
application labels, including Jobs created before this workflow existed.
Older recovery Jobs with labelled pods but unlabelled Job metadata are included
through the pods' owner UIDs, so active/pending recoveries also block teardown.
Legacy backup/verification claims are a blocking condition, not deletion targets.
Only `storage-volume-address-change-db-patroni-<number>` data PVCs may be deleted;
all other owned PVCs must be preserved and removed manually first, including
WAL-G backup history.

The script deletes resources created by our charts and templates, such as
Deployments, CronJobs, standalone Jobs, Services, and Routes. Kubernetes removes
their dependent Pods, ReplicaSets, EndpointSlices, and CronJob-owned Jobs through
garbage collection; the script does not explicitly delete those dependents or
ordinary Service Endpoints. Legacy Patroni DCS Endpoints remain explicit cleanup
targets because they hold database cluster state.
Before deleting data PVCs, the script waits up to ten minutes for owned Pods to
disappear. If Pods remain, teardown stops for inspection rather than forcing
their removal.

The Namespace, Vault service account, platform ConfigMaps, unrelated workloads,
and cluster-scoped PersistentVolumes are retained. Helm removes its own managed
resources, including any legacy Secrets it owns; this workflow does not broadly
delete namespace Secrets or service accounts. A storage class's reclaim policy
controls backing-volume disposal. A retained PV requires platform-assisted cleanup.
Unlabelled custom resources outside the explicit legacy list require review.

## Restoring in another namespace

Prepare the namespace and platform prerequisites first. Use a distinct
`deployment_target` for a parallel recovery so its route hostname does not collide
with the original. Configure corresponding OIDC redirect/logout URLs and DNS.
Run the separate `route-tls.yml` workflow if vanity Route TLS is required.

First add and review a tracked values file, for example
`helm/environments/patroni-test-recovery.yaml`, using a size with sufficient restore
and WAL headroom (the size below is an example, not a sizing recommendation):

```yaml
replicaCount: 3
persistentVolume:
  enabled: true
  storageClass: netapp-block-standard
  size: 4Gi
```

Keep credentials in Vault. The workflow applies the same selected values file to
both the preflight render and actual Patroni provisioning; it does not automatically
reuse potentially stale or credential-bearing values from the old Helm release.
Review other required overrides, including CPU/memory and image versions. If the
reviewed chart defaults are sufficient for a lost cluster, explicitly passing
`helm/charts/patroni/values.yaml` acknowledges that choice.

```sh
gh workflow run restore-environment.yml --ref main \
  -f environment=test \
  -f namespace=b5cfc6-recovery-test \
  -f deployment_target=test-recovery \
  -f backup_prefix=address_change_db_backups_recovery_test \
  -f patroni_values_file=helm/environments/patroni-test-recovery.yaml \
  -f confirm_namespace=b5cfc6-recovery-test \
  -f image_tag=YOUR_EXISTING_TAG
```

The GitHub environment still selects settings and approval rules. A namespace
override alone does not configure Vault policies, permissions, or routes. Defaults
derive the license plate from the first namespace component; another license plate
requires prepared credentials or explicit binding overrides. Optional GitHub
environment/repository variables are:

| Variable | Purpose |
| --- | --- |
| `VAULT_ROLE`, `VAULT_SERVICE_ACCOUNT` | Authentication bindings |
| `VAULT_NAMESPACE`, `VAULT_AUTH_PATH` | Vault namespace and Kubernetes auth mount |
| `VAULT_DATABASE_PATH` | Full KV v2 API base path containing the six DB entries |
| `VAULT_APP_PATH` | Application encryption entry |
| `VAULT_APP_S3_PATH` | Application S3 entry |
| `VAULT_S3_PATH` | Backup S3 entry; may use a separate identity |
| `OC_DOMAIN` | Application route domain; defaults to the existing Gold domain |

The environment's `S3_ENDPOINT`, `S3_BUCKET`, and `S3_PREFIX` identify the
**surviving recovery source**. Inspection and restore always read from that source.
The permanent backup deployment uses the same endpoint/bucket/identity with the
separately validated `backup_prefix`. For another namespace or application target,
that prefix must be explicit and cannot equal, contain, or be nested under the
source prefix. For example, `address_change_db_backups_recovery_test` is isolated
from `address_change_db_backups`; `address_change_db_backups/recovery` is rejected.
This keeps the recovered namespace's uploads and verification separate from the
original environment's latest archive. S3 permissions must allow reads from the
source and writes/listing in the isolated destination. Do not run another writer
against that destination prefix. Prefixes use slash-separated letters, numbers,
dots, underscores, and hyphens without leading/trailing slashes or `.`/`..` segments.

If the recovered namespace becomes permanent, give its subsequent database
operations their own GitHub environment/settings with `S3_PREFIX` set to that
destination. Do not redeploy its backups later using the original environment's
source prefix. Vault policies must permit the selected secret paths. The chart
layout, storage classes, and database service names still apply; arbitrary cluster
topology changes need chart review.

## Failure and retry

After teardown begins, failures leave the maintenance Lease in place. Recreated
flat-file and data-purge CronJobs remain suspended. Do not bypass the lock just to make deployment green.
Inspect the failed stage, Job logs, and resource status first. A failed backup
verification retains the recovered application/database and the lock.

Teardown logs each resource before and after deletion. Errors identify the
operation/resource/namespace and recognized API error categories without printing
arbitrary server messages or manifests. Idempotent `oc delete --ignore-not-found`
requests retry transient transport/server errors up to three attempts, with short
backoff. Permission errors and resource deletion-wait timeouts do not retry or
force removal. Provisioning and SQL restore are never automatically replayed by
this command-level retry handling.

After a successful teardown, use GitHub's **Re-run failed jobs** after reviewing
and fixing the failure. Provisioning, bootstrap, restore, application deployment,
and backup verification run as separate jobs. Successful earlier jobs are not
repeated, so a failed restore does not delete or reprovision the database again.
The resumed jobs receive the same namespace and exact archive filename selected
by the original successful teardown job; a blank archive input is not resolved
again during those retries.

Teardown is permitted only on the **first attempt** of a workflow run. Both
**Re-run all jobs** and retrying a failed teardown job are refused before the
teardown job uses deployment credentials, inspects archives, or deletes anything.
The deletion function independently enforces the same first-attempt guard. This
also means that a preflight-only failure requires a new workflow invocation.

| Failed stage | Next action |
| --- | --- |
| Preflight/teardown | Inspect the current state and any retained Lease, then start a new explicitly confirmed run if another reset is appropriate |
| Patroni provisioning | Review any partially installed Helm release; provisioning remains install-only and will not silently overwrite it |
| Bootstrap or restore | Fix the cause, then use **Re-run failed jobs**; the successful teardown/provisioning stages stay complete |
| Application or backup | Fix the cause, then use **Re-run failed jobs**; the restored database is retained |

A new invocation is a new destructive reset, not a resume: it requires namespace
confirmation again and can erase a partially recovered database. Choose an exact
archive when deliberately starting over. Review/delete terminal or stuck recovery
Jobs as appropriate; the teardown refuses active/pending Jobs.
If a restore Job actually completed but the workflow lost its status, inspect it
before retrying: `existing-empty` deliberately refuses a second restore into the
now-populated target. It will not empty that target to make a retry succeed.

Restore runs serialized in the workflow concurrency queue do not block the
current owner. Approval-waiting restores and queued/waiting application/database
operations still block teardown; stop those competing operations first.

A different workflow run cannot take over a retained lock. If the original run
cannot be resumed, stop it and all competing operations, inspect the recovered
state, then explicitly release the lock before a new invocation:

```sh
oc -n b5cfc6-test get lease address-change-restore-environment \
  -o jsonpath='{.spec.holderIdentity}{"\n"}'
# Only after the owner run is stopped and state has been reviewed:
oc -n b5cfc6-test delete lease address-change-restore-environment
```

This workflow has offline teardown tests and isolated PostgreSQL recovery tests.
Perform an environment drill before treating it as a proven recovery procedure.
