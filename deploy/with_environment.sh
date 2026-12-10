#!/usr/bin/env bash
# Runs a command with TurboBid's settings (spec 011, H-4): every setting in the environment
# file, and DATABASE_URL set to the given service's own Postgres role (H-5). The other
# services' database URLs are removed, so each process sees only its own credentials.
#
#   with_environment.sh <service> <command> [arguments...]
#
# <service> is listing, agent, worker, web or backup. Run it as the service user, which is the
# only user that can read the environment file.
set -euo pipefail

service=${1:?usage: with_environment.sh <service> <command> [arguments...]}
shift

set -a
# shellcheck source=/dev/null
source "${TURBOBID_ENVIRONMENT_FILE:-/etc/turbobid/turbobid.env}"
set +a

# OpenTelemetry uses this name to identify the service in Langfuse traces.
export OTEL_SERVICE_NAME="${OTEL_SERVICE_NAME:-turbobid-$service}"

own_database_url="${service^^}_DATABASE_URL"
if [[ -n "${!own_database_url:-}" ]]; then
  export DATABASE_URL="${!own_database_url}"
fi
for name in $(compgen -v | grep -E '_DATABASE_(URL|PASSWORD)$'); do
  unset "$name"
done

exec "$@"
