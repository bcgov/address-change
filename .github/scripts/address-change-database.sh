#!/usr/bin/env bash
set -euo pipefail

: "${OC_SERVER:?Set the GitHub Environment variable OC_SERVER}"
: "${OC_TOKEN:?Set the GitHub Environment secret OC_TOKEN}"
: "${OC_NAMESPACE:?Set the GitHub Environment variable OC_NAMESPACE}"
oc login "$OC_SERVER" --token="$OC_TOKEN"
unset OC_TOKEN

case "$TARGET_ENV" in
  test|prod) ;;
  *) echo "Shared database operations support TEST/PROD. PR databases are disposable." >&2; exit 1 ;;
esac
. "$(dirname "${BASH_SOURCE[0]}")/address-change-context.sh"
holder=$(oc -n "$OC_NAMESPACE" get lease address-change-restore-environment --ignore-not-found -o 'jsonpath={.spec.holderIdentity}')
if [[ -n "$holder" && "$holder" != "${GITHUB_RUN_ID:-manual}" ]]; then
  echo 'An environment recovery holds the maintenance lock; database operations are blocked.' >&2
  exit 1
fi
vault_options=(--set vault.enabled=true
  --set-string "vault.role=$VAULT_ROLE"
  --set-string "vault.serviceAccountName=$VAULT_SERVICE_ACCOUNT"
  --set-string "vault.namespace=$VAULT_NAMESPACE"
  --set-string "vault.authPath=$VAULT_AUTH_PATH"
  --set-string "vault.databasePath=$VAULT_DATABASE_PATH"
  --set-string "vault.s3Path=$VAULT_S3_PATH"
  --set-string "vault.appPath=$VAULT_APP_PATH"
  --set-string "vault.appS3Path=$VAULT_APP_S3_PATH")

if [[ "$OPERATION" == provision-patroni || "$OPERATION" == configure-patroni ]]; then
  chart=helm/charts/patroni
  patroni_options=()
  if [[ -n "${PATRONI_VALUES_FILE:-}" ]]; then
    # Only checked-in Helm configuration may influence a destructive rebuild.
    [[ "$PATRONI_VALUES_FILE" =~ ^helm/[A-Za-z0-9_./-]+[.]ya?ml$ && "$PATRONI_VALUES_FILE" != *..* ]] || {
      echo 'PATRONI_VALUES_FILE must be a tracked YAML file under helm/' >&2; exit 1;
    }
    git ls-files --error-unmatch -- "$PATRONI_VALUES_FILE" >/dev/null
    patroni_options+=(--values "$PATRONI_VALUES_FILE")
  fi
  helm dependency build "$chart"
  if [[ "${PATRONI_PLAN_ONLY:-false}" == true ]]; then
    : "${PATRONI_PLAN_FILE:?Supply the replacement StatefulSet plan output path}"
    umask 077
    helm template address-change-db "$chart" -n "$OC_NAMESPACE" \
      "${patroni_options[@]}" "${vault_options[@]}" --show-only templates/statefulset.yaml |
      oc -n "$OC_NAMESPACE" create --dry-run=client --validate=false -f - -o json > "$PATRONI_PLAN_FILE"
    exit
  fi
  if [[ "$OPERATION" == provision-patroni ]]; then
    helm install address-change-db "$chart" -n "$OC_NAMESPACE" \
      "${patroni_options[@]}" "${vault_options[@]}" --wait --timeout 15m
  else
    helm upgrade address-change-db "$chart" -n "$OC_NAMESPACE" \
      "${patroni_options[@]}" "${vault_options[@]}" --reset-then-reuse-values --wait --timeout 15m
  fi
  oc -n "$OC_NAMESPACE" get service address-change-db-patroni -o name
  exit
fi

if [[ "$OPERATION" == bootstrap ]]; then
  oc -n "$OC_NAMESPACE" get service address-change-db-patroni -o name
  chart=helm/charts/address-change-db-bootstrap
  helm dependency build "$chart"
  helm upgrade --install address-change-db-bootstrap "$chart" \
    -n "$OC_NAMESPACE" "${vault_options[@]}" --reset-then-reuse-values --wait --timeout 10m
  exit
fi

: "${S3_ENDPOINT:?Set the GitHub Environment variable S3_ENDPOINT}"
: "${S3_BUCKET:?Set the GitHub Environment variable S3_BUCKET}"
chart=helm/charts/address-change-db-backup
release=address-change-db-backup
options=("${vault_options[@]}" -n "$OC_NAMESPACE" -f "$chart/environments/$TARGET_ENV.yaml"
  --set backup-storage.enabled=false
  --set-string "s3.endpoint=$S3_ENDPOINT"
  --set-string "s3.bucket=$S3_BUCKET"
  --set-string "s3.prefix=${S3_PREFIX:-address_change_db_backups}"
  --set-string "s3.region=${S3_REGION:-us-east-1}")

helm repo add bcgov https://bcgov.github.io/helm-charts
helm dependency build "$chart"

case "$OPERATION" in
  deploy-backup)
    claims=$(oc -n "$OC_NAMESPACE" get pvc \
      "$release-backup-pvc" "$release-verification-pvc" --ignore-not-found -o name)
    if [[ -n "$claims" ]]; then
      echo "Preserve the existing archives and follow the PVC-to-S3 migration instructions before deploying." >&2
      exit 1
    fi
    helm upgrade --install "$release" "$chart" "${options[@]}" --reset-then-reuse-values --wait --timeout 15m
    # Refresh env-based credentials even when the chart did not change.
    oc -n "$OC_NAMESPACE" rollout restart deployment/"$release"-s3
    oc -n "$OC_NAMESPACE" rollout status deployment/"$release"-s3 --timeout=5m
    ;;
  recover|inspect-backup)
    attempt=$(python3 -c 'import uuid; print(uuid.uuid4().hex[:12])')
    operation_options=(--set recovery.standaloneScripts=true --set-string "recovery.attempt=$attempt"
      --show-only templates/operation-scripts.yaml)
    if [[ "$OPERATION" == recover ]]; then
      : "${RECOVERY_DATABASE:?Supply the recovery target database name}"
      operation_options+=(--set recovery.enabled=true --show-only templates/recovery-job.yaml
        --show-only templates/operation-networkpolicy.yaml)
    else
      operation_options+=(--set "archiveCheck.validateEnvironment=${VALIDATE_ENVIRONMENT:-false}" --set archiveCheck.enabled=true --show-only templates/archive-check-job.yaml)
    fi
    created=$(helm template "$release" "$chart" "${options[@]}" \
      "${operation_options[@]}" \
      --set-string "recovery.mode=${RECOVERY_MODE:-new-database}" \
      --set-string "recovery.database=${RECOVERY_DATABASE:-}" \
      --set-string "recovery.object=$RECOVERY_ARCHIVE" \
      |
      oc -n "$OC_NAMESPACE" create -f - -o name)
    job=$(printf '%s\n' "$created" | awk '/^job[.]batch\// {print}')
    [[ -n "$job" ]] || { echo "No operation Job created" >&2; exit 1; }
    echo "Created $job in $OC_NAMESPACE"
    deadline=$((SECONDS + 3900))
    while (( SECONDS < deadline )); do
      conditions=$(oc -n "$OC_NAMESPACE" get "$job" \
        -o 'jsonpath={range .status.conditions[?(@.status=="True")]}{.type}{" "}{end}')
      case " $conditions " in
        *" Complete "*)
          logs=$(oc -n "$OC_NAMESPACE" logs "$job" -c restore)
          printf '%s\n' "$logs"
          if [[ "$OPERATION" == inspect-backup ]]; then
            archive=$(printf '%s\n' "$logs" | sed -n 's/^ARCHIVE_SELECTED=//p')
            [[ "$archive" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*[.]sql[.]gz$ ]] || exit 1
            [[ -z "${GITHUB_OUTPUT:-}" ]] || printf 'archive=%s\n' "$archive" >> "$GITHUB_OUTPUT"
          fi
          exit 0 ;;

        *" Failed "*)
          oc -n "$OC_NAMESPACE" logs "$job" -c restore ||
            oc -n "$OC_NAMESPACE" describe "$job"
          exit 1
          ;;
      esac
      sleep 10
    done
    oc -n "$OC_NAMESPACE" describe "$job"
    exit 1
    ;;
  *) echo "Unknown operation: $OPERATION" >&2; exit 2 ;;
esac
