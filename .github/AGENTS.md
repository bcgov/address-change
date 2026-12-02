# GitHub workflows

- PR deploys run through `workflows/reusable-deploy.yml`; tests through `workflows/reusable-tests.yml`.
- Manual and reusable TEST/PROD database operations use `workflows/address-change-database.yml` and `scripts/address-change-database.sh`; see `../helm/OPERATIONS.md`.
- `workflows/restore-environment.yml` orchestrates destructive recovery through the shared database script and reusable app deploy. Its maintenance Lease intentionally survives failures; see `../helm/RESTORE-ENVIRONMENT.md`.
- Teardown is a separate, first-attempt-only job. Later provisioning/bootstrap/recovery jobs call the reusable database workflow and can resume through failed-job retries without repeating deletion.
- Use the `github-actions` skill when authoring or reviewing workflows.
- Use bcgov shared actions and workflows (`bcgov/action-*`, `bcgov/actions/*`, `bcgov/actions-openshift/*`, `bcgov/quickstart-openshift-helpers`) as provided; don't copy or fork them.
- Never pin `@main`. Pin bcgov shared actions to a published release SHA with a `# vX.Y.Z` comment.
- Vanity Route TLS (`bcgov/actions-openshift/route-tls`) is managed only by the standalone on-demand `workflows/route-tls.yml` (`workflow_dispatch`). Never embed it in `merge.yml`, `release.yml`, or continuous deployment pipelines.
