{{- define "ac-db.provision.vault" -}}
{{- toJson (dict "secrets" (list (dict "path" (printf "%s/patroni-superuser" (required "vault.databasePath is required" .Values.vault.databasePath)) "fields" (list (dict "env" "PGUSER" "key" "username") (dict "env" "PGPASSWORD" "key" "password"))) (dict "path" (printf "%s/backup" (required "vault.databasePath is required" .Values.vault.databasePath)) "fields" (list (dict "env" "BACKUP_USER" "key" "username") (dict "env" "BACKUP_PASSWORD" "key" "password"))))) -}}
{{- end -}}
{{- define "ac-db.archive.vault" -}}
{{- $secrets := list (dict "path" (required "vault.s3Path is required" .Values.vault.s3Path) "fields" (list (dict "env" "AWS_ACCESS_KEY_ID" "key" "AWS_ACCESS_KEY_ID") (dict "env" "AWS_SECRET_ACCESS_KEY" "key" "AWS_SECRET_ACCESS_KEY"))) -}}
{{- if .Values.archiveCheck.validateEnvironment -}}
{{- range $i, $role := list "patroni-superuser" "patroni-admin" "patroni-replication" "migration" "runtime" "backup" -}}
{{- $secrets = append $secrets (dict "path" (printf "%s/%s" $.Values.vault.databasePath $role) "fields" (list (dict "env" (printf "CHECK_USER_%d" $i) "key" "username") (dict "env" (printf "CHECK_PASSWORD_%d" $i) "key" "password"))) -}}
{{- end -}}
{{- $secrets = append $secrets (dict "path" (required "vault.appPath is required" .Values.vault.appPath) "fields" (list (dict "env" "CHECK_ENCRYPTION" "key" "ADDRESS_CHANGE_ENCRYPTION_KEYS") (dict "env" "CHECK_SFTP" "key" "SFTP_CREDENTIAL_ENCRYPTION_KEY"))) -}}
{{- $fields := list -}}
{{- range $i, $key := list "AWS_ACCESS_KEY_ID" "AWS_SECRET_ACCESS_KEY" "FLAT_FILE_S3_BUCKET" "FLAT_FILE_S3_ENDPOINT" -}}
{{- $fields = append $fields (dict "env" (printf "CHECK_APP_S3_%d" $i) "key" $key) -}}
{{- end -}}
{{- $secrets = append $secrets (dict "path" (required "vault.appS3Path is required" .Values.vault.appS3Path) "fields" $fields) -}}
{{- end -}}
{{- toJson (dict "secrets" $secrets) -}}
{{- end -}}
{{- define "ac-db.backup.vault" -}}
{{- toJson (dict "secrets" (list (dict "path" (required "vault.s3Path is required" .Values.vault.s3Path) "fields" (list (dict "env" "AWS_ACCESS_KEY_ID" "key" "AWS_ACCESS_KEY_ID") (dict "env" "AWS_SECRET_ACCESS_KEY" "key" "AWS_SECRET_ACCESS_KEY"))) (dict "path" (printf "%s/backup" (required "vault.databasePath is required" .Values.vault.databasePath)) "fields" (list (dict "env" "DATABASE_USER" "key" "username") (dict "env" "DATABASE_PASSWORD" "key" "password"))))) -}}
{{- end -}}
{{- define "ac-db.recovery.vault" -}}
{{- toJson (dict "secrets" (list (dict "path" (required "vault.s3Path is required" .Values.vault.s3Path) "fields" (list (dict "env" "AWS_ACCESS_KEY_ID" "key" "AWS_ACCESS_KEY_ID") (dict "env" "AWS_SECRET_ACCESS_KEY" "key" "AWS_SECRET_ACCESS_KEY"))) (dict "path" (printf "%s/patroni-superuser" (required "vault.databasePath is required" .Values.vault.databasePath)) "fields" (list (dict "env" "PGUSER" "key" "username") (dict "env" "RECOVERY_PASSWORD" "key" "password"))) (dict "path" (printf "%s/migration" (required "vault.databasePath is required" .Values.vault.databasePath)) "fields" (list (dict "env" "MIGRATION_ROLE" "key" "username"))) (dict "path" (printf "%s/runtime" (required "vault.databasePath is required" .Values.vault.databasePath)) "fields" (list (dict "env" "RUNTIME_ROLE" "key" "username"))))) -}}
{{- end -}}
