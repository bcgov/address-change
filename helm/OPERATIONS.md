# Address Change database operations

This repository owns the TEST/PROD database charts and the manual/reusable
**Address Change database operations** workflow. DEV/PR previews continue to use
the disposable PostgreSQL templates in `common/`.

For destructive teardown and full application/database rebuild, use
**Restore environment** and the self-contained [environment restore runbook](RESTORE-ENVIRONMENT.md).
It checks and pins the archive before teardown, restores before Flyway, and
deploys/verifies backups last. It requires explicit namespace confirmation and an
isolated destination `backup_prefix` for alternate namespaces/application targets.
Teardown runs separately from provisioning, bootstrap, restore, app deployment,
and backups. Use **Re-run failed jobs** to resume later failures. Teardown itself
refuses reruns, including **Re-run all jobs**; another wipe needs a fresh invocation
and namespace confirmation.

| Component | Source | Helm release |
| --- | --- | --- |
| Patroni PostgreSQL cluster | `helm/charts/patroni` | `address-change-db` |
| Database, schema, roles, and grants | `helm/charts/address-change-db-bootstrap` | `address-change-db-bootstrap` |
| S3 backups, verification, and recovery | `helm/charts/address-change-db-backup` | `address-change-db-backup` |
| Shared grants and Vault templates | `helm/charts/address-change-db-permissions` | Library only |

## Repository handover

The charts, tests, runbooks, `.github/scripts/address-change-database.sh`, and
`.github/workflows/address-change-database.yml` were imported from
`bcgov-c/loc-tools` main at commit
`a7ade9ee8106f0fc7796de0d3656f6396e67a266`.
The vendored Patroni chart retains its upstream provenance and licence.

**Moving these files does not require reinstalling the database.** Release names,
resource names, namespaces, Vault paths, S3 prefixes, and local chart dependency
paths remain unchanged. Existing releases can be managed from this repository.
Do not uninstall releases or delete PVCs as part of the handover.

1. Configure the settings below in the `address-change` GitHub repository and
   its existing `test` and `prod` environments. Settings do not transfer with files.
2. Merge this repository's migration so the manually triggered workflow is
   available on its default branch.
3. Retire the old workflow in `loc-tools` and let any in-flight database runs
   finish before starting operations here. Concurrency groups do not coordinate
   between repositories; never operate both workflows concurrently.
4. Run the next required database operation from `address-change`, then verify
   its rollout and backup/verification results. Existing installations do not
   need `provision-patroni` or `bootstrap` solely because the repository changed.

The paired `loc-tools` change removes its chart and workflow sources and leaves
a link here. Merge that removal after the destination is ready.

## GitHub settings

Use **Settings → Secrets and variables → Actions**, including environment settings.

The [environment restore guide](RESTORE-ENVIRONMENT.md) lists additional Vault
binding and route overrides shared by the database and application workflows.

| Setting | Type | Scope and purpose |
| --- | --- | --- |
| `OC_TOKEN` | Secret | Existing repository or environment deployment credential; must have database operations permissions in the target namespace |
| `OC_SERVER` | Variable | Repository default is suitable when both environments use the same Gold API |
| `OC_NAMESPACE` | Variable | Environment-specific: `b5cfc6-test` or `b5cfc6-prod` |
| `S3_ENDPOINT` | Variable | Repository default is suitable for a shared endpoint |
| `S3_BUCKET` | Variable | Environment-specific backup destination |
| `S3_PREFIX` | Optional variable | Defaults to `address_change_db_backups`; preserve any existing override |
| `S3_REGION` | Optional variable | Defaults to `us-east-1`; preserve any existing override |
| `VAULT_S3_PATH` | Optional variable | Full KV v2 API path if backups use a separate S3 identity; otherwise defaults to the application's environment S3 entry |

Retain the environment's existing reviewers and deployment branch restrictions.
Confirm `OC_TOKEN` has the permissions previously used by the `loc-tools`
workflow, including Helm release management, workload/RBAC management, and Job
log access. Do not assume that a token suitable only for application deployments
has those permissions. Do not copy runtime credentials into GitHub.

## Operations

Open **Actions → Address Change database operations → Run workflow** and choose
TEST or PROD. Review the selected branch and environment before starting.

The destructive parent workflow is **Restore environment**, not an operation in
this menu. It reuses this workflow's database script and the existing reusable
application deployment. Its [runbook](RESTORE-ENVIRONMENT.md) includes failure/retry steps.

| Operation | When to use |
| --- | --- |
| `provision-patroni` | Install a new cluster; fails when the release already exists |
| `configure-patroni` | Upgrade an existing cluster's configuration, including its Vault startup |
| `bootstrap` | Create/reconcile the application database, schema, and roles |
| `deploy-backup` | Install/upgrade the S3 backup deployment and reconcile the backup role |
| `recover` | Restore into an unused database (`new-database`, default) or the empty bootstrapped application database (`existing-empty`); blank archive selects the latest |
| `inspect-backup` | Download/check an exact or latest archive without restoring it; reusable output `archive` identifies the selected filename |

For a new environment: prepare Vault credentials, run `provision-patroni`, then
`bootstrap`, redeploy the application to run Flyway, and run `deploy-backup`.
Create a new backup after Flyway has created the tables, then verify that archive.

For disaster recovery, use a different order: provision, bootstrap, then recover a selected
known-good archive with `recovery_mode=existing-empty` into `address_change`.
Keep applications and Flyway stopped until recovery succeeds. Then deploy the
application and resume backups. See the recovery runbook's full-environment
section; do not run the fresh-install Flyway step before a restore.

For existing installations, preserve credentials and reviewed Helm settings.
Follow the [Vault migration guide](charts/address-change-db-permissions/VAULT.md)
when changing credential sources. Use the
[backup guide](charts/address-change-db-backup/README.md) for manual backup and
verification commands and the
[recovery runbook](charts/address-change-db-backup/RECOVERY.md) for restore drills.

## Calling the workflow from a parent

The database workflow accepts both `workflow_dispatch` and `workflow_call`.
Manual operations continue to work. A parent calls it at the **job** level and
uses `needs` to wait for each operation. For example, these two stages provision
and bootstrap a new cluster; this is not a complete disaster-recovery workflow:

```yaml
name: Rebuild infrastructure
on:
  workflow_dispatch:
    inputs:
      environment:
        type: choice
        options: [test, prod]
        default: test
        required: true

permissions:
  contents: read

# Use a different group from the child, or the parent can block its own jobs.
concurrency:
  group: address-change-rebuild-${{ inputs.environment }}
  cancel-in-progress: false

jobs:
  provision:
    uses: ./.github/workflows/address-change-database.yml
    with:
      operation: provision-patroni
      environment: ${{ inputs.environment }}
    secrets:
      OC_TOKEN: ${{ secrets.OC_TOKEN }}

  bootstrap:
    needs: [provision]
    uses: ./.github/workflows/address-change-database.yml
    with:
      operation: bootstrap
      environment: ${{ inputs.environment }}
    secrets:
      OC_TOKEN: ${{ secrets.OC_TOKEN }}
```

The local `uses` path selects the same commit as the parent. The parent must
grant `contents: read` so the child can check out its script and charts. Calls
from another repository are outside this entry point's intended use: checkout
and environment settings use the caller's repository context.

| Input | Required | Values/default |
| --- | --- | --- |
| `operation` | Yes | `provision-patroni`, `configure-patroni`, `bootstrap`, `deploy-backup`, `recover`, `inspect-backup` |
| `environment` | Yes | `test`, `prod` |
| `namespace` | No | Destination override; blank uses environment `OC_NAMESPACE` |
| `patroni_values_file` | No | Reviewed tracked YAML under `helm/` for Patroni provision/configure; the restore parent passes the same file it checked before teardown |
| `recovery_database` | For `recover` | Target name |
| `recovery_mode` | No | `new-database` (default), `existing-empty` |
| `recovery_archive` | No | Exact archive filename; blank selects latest |

Reusable inputs are strings, so a validation job rejects invalid environments,
operations, recovery modes, and missing recovery targets **before** the deployment
job selects an environment or uses credentials. Helm and PostgreSQL perform the
target-specific checks described in the recovery runbook.

Scripted recovery and inspection create their own temporary scripts ConfigMap;
they do not require a running backup deployment. Shared database/app workflows
refuse another restore run's maintenance Lease. See the environment runbook for
binding overrides and lock recovery.

Pass `OC_TOKEN` explicitly as shown, even when it is stored only in the target
environment. The child binds its deployment job to the selected environment,
whose same-named secret takes precedence. It also uses that environment's
variables and approval/branch protections. Environment secrets cannot be set
on the calling job. See [GitHub's reusable-workflow guidance](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows).
Database and S3 runtime credentials remain in Vault.

Manual and reusable database operations share the child's per-environment
concurrency group. That serializes **individual operations**, not the whole
parent sequence. Plan an exclusive maintenance window for a full rebuild so
manual operations cannot interleave between stages. Do not use
`address-change-database-<environment>` as the parent's concurrency group.
There is no implicit teardown or automatic application deployment in the child.

For disaster recovery, the eventual parent must prepare and pause backup/recovery
services before calling `recover`, supply `recovery_mode: existing-empty` and
an exact archive, and keep Flyway/writers stopped until that stage succeeds.

## Local checks

From the repository root, with Helm, Bash, Python, and PyYAML installed:

```sh
helm repo add bcgov https://bcgov.github.io/helm-charts
helm dependency build helm/charts/patroni
helm dependency build helm/charts/address-change-db-bootstrap
helm dependency build helm/charts/address-change-db-backup

helm lint helm/charts/patroni
helm lint helm/charts/address-change-db-bootstrap
helm lint helm/charts/address-change-db-backup

python3 helm/charts/patroni/tests/test_chart.py
python3 helm/charts/address-change-db-backup/tests/test_chart.py
python3 helm/charts/address-change-db-backup/tests/test_s3_operations.py
python3 helm/charts/address-change-db-permissions/tests/test_vault.py
python3 helm/tests/test_database_workflow.py
python3 helm/tests/test_restore_environment.py

# Isolated PostgreSQL 18 Docker test using synthetic data; requires the test image.
RUN_POSTGRES_RECOVERY_TESTS=1 python3 helm/charts/address-change-db-backup/tests/test_recovery_postgres.py

bash -n .github/scripts/address-change-database.sh
bash -n .github/scripts/address-change-context.sh
bash -n helm/charts/address-change-db-backup/files/s3-operations.sh
```

These checks do not connect to OpenShift or Vault. Live policies, permissions,
quota, image pulls, and restore results still require an environment drill.
