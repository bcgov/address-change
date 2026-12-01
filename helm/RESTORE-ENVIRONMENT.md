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

## Run the workflow

Open **Actions → Restore environment → Run workflow**.

| Input | Value |
| --- | --- |
| `environment` | `test` or `prod`; supplies GitHub settings and approval rules |
| `namespace` | Blank uses that environment's `OC_NAMESPACE` |
| `deployment_target` | Blank uses `test`/`prod`; changes application names and route suffix |
| `image_tag` | Existing tag shared by all three application images |
| `recovery_archive` | Exact `.sql.gz` filename within `S3_PREFIX`; blank selects latest before teardown |
| `confirm_namespace` | Type the exact resolved namespace to acknowledge destruction |
| `resume_scheduled_jobs` | Default false; enable only when recovered flat-file deliveries should resume |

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
3. Acquire the namespace's maintenance Lease, reject in-flight deployment/database
   workflows, print the deletion scope, stop writers, and delete owned resources.
   Remove the three database Helm releases and delete Patroni PVCs last.
4. Provision Patroni, bootstrap credentials/grants from Vault, and restore into
   the empty `address_change` database with `existing-empty` mode.
5. Call the existing reusable application deployment. Flyway runs against the
   restored database. Keep scheduled flat-file deliveries suspended.
6. Deploy database backups, check all three deployments, create a fresh S3 backup,
   and verify it by restoring locally in the backup container. Optionally enable
   flat-file deliveries, then release the maintenance Lease.

After success, check application login and a known restored draft. Confirm routes,
scheduled deliveries, and backup schedules are appropriate before reopening access.
The workflow summary records the destination, archive, and result.

## Deletion boundary

Deletion is restricted to the selected `app: address-change-<target>` label,
the `address-change-db`, `address-change-db-bootstrap`, and
`address-change-db-backup` Helm releases, and explicit legacy Patroni/backup
ConfigMaps, DCS Endpoints, and PVC names. The workflow refuses another Address Change app target,
active/pending Address Change Jobs, or unrelated pods using selected PVCs.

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

```sh
gh workflow run restore-environment.yml --ref main \
  -f environment=test \
  -f namespace=b5cfc6-recovery-test \
  -f deployment_target=test-recovery \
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

S3 location variables must point to the **surviving source backup bucket/prefix**.
Do not substitute an empty destination bucket for the archive source. Vault role
policies must permit those paths. The chart layout, storage classes, and database
service names still apply; arbitrary cluster topology changes need chart review.

## Failure and retry

After teardown begins, failures leave the maintenance Lease in place and the
flat-file CronJob suspended. Do not bypass the lock just to make deployment green.
Inspect the failed stage, Job logs, and resource status first. A failed backup
verification retains the recovered application/database and the lock.

GitHub's **Re-run failed jobs** can resume after fixing a problem. A rerun of the
rebuild job performs teardown again, destroying any partial recovery; it still
uses the original workflow inputs, and a blank archive is selected again. Supply
an exact filename for repeatable recovery. **Re-run all jobs** also repeats the
destructive stages. Review/delete terminal or stuck recovery Jobs as appropriate;
the teardown refuses active/pending Jobs.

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
