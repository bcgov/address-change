#!/usr/bin/env bash
# Source from operational scripts; exports non-secret Vault bindings only.
: "${OC_NAMESPACE:?OC_NAMESPACE is required}"
if [[ ! "$OC_NAMESPACE" =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]]; then
  echo 'Invalid target namespace' >&2; return 1 2>/dev/null || exit 1
fi
license_plate=${OC_NAMESPACE%%-*}
if [[ "${TARGET_ENV:-dev}" == test || "${TARGET_ENV:-dev}" == prod ]]; then
  other=test
  [[ "$TARGET_ENV" != test ]] || other=prod
  if [[ "$OC_NAMESPACE" =~ -($other|dev|tools)(-|$) ]]; then
    echo 'Namespace conflicts with the shared database environment' >&2; return 1 2>/dev/null || exit 1
  fi
fi
vault_engine=nonprod
[[ "${TARGET_ENV:-dev}" != prod ]] || vault_engine=prod
vault_base="$license_plate-$vault_engine/data/address-change-api-${TARGET_ENV:-dev}"
export VAULT_ROLE=${VAULT_ROLE:-$license_plate-$vault_engine}
export VAULT_SERVICE_ACCOUNT=${VAULT_SERVICE_ACCOUNT:-$license_plate-vault}
export VAULT_DATABASE_PATH=${VAULT_DATABASE_PATH:-$vault_base/address-change-db}
export VAULT_APP_PATH=${VAULT_APP_PATH:-$vault_base/address-change-app}
export VAULT_S3_PATH=${VAULT_S3_PATH:-$vault_base/address-change-s3}
export VAULT_APP_S3_PATH=${VAULT_APP_S3_PATH:-$vault_base/address-change-s3}
export VAULT_NAMESPACE=${VAULT_NAMESPACE:-platform-services}
export VAULT_AUTH_PATH=${VAULT_AUTH_PATH:-auth/k8s-gold}
for variable in VAULT_ROLE VAULT_SERVICE_ACCOUNT VAULT_DATABASE_PATH VAULT_APP_PATH VAULT_S3_PATH VAULT_APP_S3_PATH VAULT_NAMESPACE VAULT_AUTH_PATH; do
  if [[ ! "${!variable}" =~ ^[A-Za-z0-9_./-]+$ ]]; then
    echo "Invalid non-secret Vault binding: $variable" >&2; return 1 2>/dev/null || exit 1
  fi
done
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  : "${GITHUB_OUTPUT:?GITHUB_OUTPUT is required}"
  for variable in OC_NAMESPACE VAULT_ROLE VAULT_SERVICE_ACCOUNT VAULT_DATABASE_PATH VAULT_APP_PATH VAULT_S3_PATH VAULT_APP_S3_PATH VAULT_NAMESPACE VAULT_AUTH_PATH; do
    printf '%s=%s\n' "$variable" "${!variable}" >> "$GITHUB_OUTPUT"
  done
fi
