#!/usr/bin/env bash
# Nightly database dump to S3 (spec 011, H-6), run as root by turbobid-backup.service through
# with_environment.sh (for FILES_BUCKET and AWS_REGION). Keeps the newest seven dumps.
#
# The data of the `registry` schema is left out: it reloads from data.gov.il (the nightly
# sync, or J-1 in infra/README.md). Its tables are still dumped, empty, so a restore gives
# listing-service the schema its migrations expect.
set -Eeuo pipefail

bucket=${FILES_BUCKET:?FILES_BUCKET is required}
dumps_to_keep=7
key="backups/turbobid-$(date -u +%Y%m%dT%H%M%SZ).dump"

runuser -u postgres -- pg_dump --format=custom --exclude-table-data='registry.*' turbobid \
  | aws s3 cp - "s3://$bucket/$key" --only-show-errors
echo "backup: wrote s3://$bucket/$key"

aws s3api list-objects-v2 --bucket "$bucket" --prefix backups/turbobid- \
  --query 'Contents[].Key' --output text \
  | tr '\t' '\n' | sort | head -n -"$dumps_to_keep" \
  | while read -r old_key; do
      aws s3 rm "s3://$bucket/$old_key" --only-show-errors
      echo "backup: removed s3://$bucket/$old_key"
    done
