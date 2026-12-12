#!/usr/bin/env bash
# Deploys one commit of TurboBid to this instance (spec 011, D-1 to D-6). Run as root:
#
#   TURBOBID_REPO_URL=<git url> deploy.sh <commit>
#
# The deploy workflow pipes this file over SSH, so the script that runs is always the one in
# the commit being deployed. Each deploy builds a new release directory, switches the
# `current` link to it and restarts the units. When a step fails, or a service is not healthy
# in time, normal deploys restore the previous release (D-4). The first 051d cutover
# instead holds traffic and consumers for a compatible retry (see PRESENTATION.md).
#
# The paths, the service user and the health timeout can be overridden, so the tests run this
# script in a temporary directory with stub commands.
set -Eeuo pipefail

commit=${1:?usage: deploy.sh <commit>}
[[ "$commit" =~ ^[0-9a-f]{40}$ ]] || { echo "expected a full commit SHA" >&2; exit 1; }
repo_url=${TURBOBID_REPO_URL:?TURBOBID_REPO_URL is required}
root=${TURBOBID_ROOT:-/opt/turbobid}
config_dir=${TURBOBID_CONFIG_DIR:-/etc/turbobid}
service_user=${TURBOBID_USER:-turbobid}
aws_region=${TURBOBID_AWS_REGION:-us-east-1}
health_timeout_seconds=${TURBOBID_HEALTH_TIMEOUT_SECONDS:-60}
releases_to_keep=3

# Nanoseconds keep releases in deploy order when sorted by name.
release="$root/releases/$(date -u +%Y%m%d%H%M%S%N)-${commit:0:12}"
trusted="$config_dir/deployments/${release##*/}"
install -d -m 0755 "$config_dir"
exec 9>"$config_dir/deploy.lock"
flock -n 9 || { echo "another deployment is running" >&2; exit 1; }
previous_release=$(readlink "$root/current" || true)
candidate=$(mktemp -d "$config_dir/.candidate.XXXXXXXX")
trap 'rm -rf "$candidate"' EXIT
cutover_started=false
restore_settings=false
step="start"
switched=false

log() { echo "[deploy] $*" >&2; }

as_service_user() { sudo --user="$service_user" --set-home -- "$@"; }

# The lines of deploy/services whose directory exists in the release (D-6).
services_in() {
  local release_dir=$1 unit directory health migrations
  local files="$config_dir/deployments/${1##*/}"
  [[ -d "$files" ]] || files=$trusted
  while read -r unit directory health migrations; do
    [[ -z "$unit" || "$unit" == \#* ]] && continue
    if [[ -d "$release_dir/$directory" ]]; then
      echo "$unit $directory $health $migrations"
    else
      log "skipping $unit: $directory is not in this release"
    fi
  done < "$files/deploy/services"
}

units_in() {
  local unit rest
  services_in "$1" | while read -r unit rest; do echo "$unit"; done
}

fetch_release() {
  local repo="$config_dir/source.git"
  install -d -m 0700 "$repo" "$config_dir/deployments" "$trusted"
  git init --quiet --bare "$repo"
  git -C "$repo" fetch --quiet --depth=1 "$repo_url" "$commit"
  [[ $(git -C "$repo" rev-parse FETCH_HEAD) == "$commit" ]]
  # Extract independently before running any build as the service account.
  git -C "$repo" archive "$commit" deploy | tar -x -C "$trusted"
  as_service_user mkdir -p "$release"
  git -C "$repo" archive "$commit" | as_service_user tar -x -C "$release"
}

install_dependencies() {
  (cd "$release" && as_service_user uv sync --locked --no-dev)
}

build_web() {
  [[ -d "$release/web" ]] || return 0
  (cd "$release/web" && as_service_user npm ci --no-audit --no-fund && as_service_user npm run build)
}

prepare_environment() {
  aws ssm get-parameters-by-path --region "$aws_region" --path /turbobid/ --recursive \
    --with-decryption --output json \
    | python3 "$trusted/deploy/write_environment.py" \
      --settings "$trusted/deploy/settings.env" --output-dir "$candidate"
}

publish_environment() {
  chown "$service_user:" "$candidate/turbobid.env"
  mv -f "$candidate/proxy.env" "$config_dir/proxy.env"
  mv -f "$candidate/backup.env" "$config_dir/backup.env"
  mv -f "$candidate/turbobid.env" "$config_dir/turbobid.env"
}

snapshot_environment() {
  local file
  for file in turbobid.env proxy.env backup.env; do
    if [[ -f "$config_dir/$file" ]]; then
      cp -p "$config_dir/$file" "$candidate/$file.previous"
    fi
  done
  restore_settings=true
}

restore_environment() {
  local file
  for file in turbobid.env proxy.env backup.env; do
    if [[ -f "$candidate/$file.previous" ]]; then
      mv -f "$candidate/$file.previous" "$config_dir/$file" || return 1
    else
      rm -f "$config_dir/$file" || return 1
    fi
  done
}

run_migrations() {
  local unit directory health migrations
  while read -r unit directory health migrations; do
    [[ "$migrations" == "-" ]] && continue
    log "migrating $directory"
    (cd "$release" && as_service_user env TURBOBID_ENVIRONMENT_FILE="$config_dir/turbobid.env" \
      deploy/with_environment.sh "$(basename "$directory")" \
      .venv/bin/alembic -c "$migrations" upgrade head)
  done < <(services_in "$release")
}

switch_current() {
  ln -sfn "$1" "$root/current.new"
  mv -T "$root/current.new" "$root/current"
}

restart_units() {
  local units files="$config_dir/deployments/${1##*/}"
  # The first rollback after adopting the trusted checkout has no earlier copy.
  [[ -d "$files" ]] || files=$trusted
  mapfile -t units < <(units_in "$1")
  "$files/deploy/install_configuration.sh" "$files"
  systemctl enable --quiet "${units[@]}" turbobid-backup.timer
  systemctl restart "${units[@]}"
  systemctl reload caddy
}

unhealthy_units() {
  local unit directory health migrations
  services_in "$1" | while read -r unit directory health migrations; do
    if [[ "$health" == "-" ]]; then
      systemctl is-active --quiet "$unit" || echo "$unit"
    else
      curl --fail --silent --max-time 2 --output /dev/null "$health" || echo "$unit"
    fi
  done
}

# Waits until every unit of the release is healthy (D-3); on time out prints their last logs.
check_health() {
  local deadline=$((SECONDS + health_timeout_seconds)) unhealthy unit
  while true; do
    unhealthy=$(unhealthy_units "$1" 2> /dev/null)
    [[ -z "$unhealthy" ]] && return 0
    if ((SECONDS >= deadline)); then
      log "not healthy after ${health_timeout_seconds} s: ${unhealthy//$'\n'/ }"
      for unit in $unhealthy; do
        log "last log lines of $unit:"
        journalctl --unit "$unit" --lines 30 --no-pager >&2 || true
      done
      return 1
    fi
    sleep 1
  done
}

remove_old_releases() {
  local current_target old pinned="" pin="$config_dir/presentation-backups/pinned"
  if [[ -f "$pin" ]]; then
    read -r pinned < "$pin" || return 1
  fi
  current_target=$(readlink "$root/current")
  find "$root/releases" -mindepth 1 -maxdepth 1 -type d -print0 | sort -z \
    | head -z -n -"$releases_to_keep" | while IFS= read -r -d '' old; do
      [[ "$old" == "$current_target" || "$old" == "$pinned" ]] ||
        rm -rf "$old" "$config_dir/deployments/${old##*/}"
    done
}

roll_back() {
  if [[ "$restore_settings" == true ]] && ! restore_environment; then
    trap - EXIT
    log "Environment restore failed. Recover settings from $candidate before restarting."
    return 1
  fi
  if [[ "$switched" != true ]]; then
    log "the previous release kept serving; nothing was switched"
  elif [[ -z "$previous_release" ]]; then
    log "there is no previous release to go back to"
  else
    log "rolling back to $previous_release"
    switch_current "$previous_release"
    restart_units "$previous_release"
    if check_health "$previous_release"; then
      log "the previous release is serving again"
    else
      log "the previous release is not healthy either"
    fi
  fi
  rm -rf "$release" "$trusted"
}

on_failure() {
  local status=$?
  # A failure inside a subshell ends only that subshell; the main shell then fails in turn
  # and rolls back once.
  if [[ "$BASHPID" != "$$" ]]; then exit "$status"; fi
  trap - ERR
  set +e
  log "FAILED at step: $step"
  if [[ "$cutover_started" != true ]]; then
    roll_back
  fi
  exit 1
}
trap on_failure ERR

step="fetch the commit"
fetch_release
step="install dependencies"
install_dependencies
step="build the web app"
build_web
step="validate publication settings and host marker"
prepare_environment
mode=$(python3 "$trusted/deploy/publication_mode.py" "$config_dir" "$candidate")
if [[ "$mode" == cutover ]]; then
  source "$trusted/deploy/presentation.sh"
  cut_over </dev/null
else
  [[ "$mode" == normal ]]
  step="write the environment file"
  snapshot_environment
  publish_environment
  step="run the migrations"
  run_migrations
  step="switch current"
  switch_current "$release"
  switched=true
  step="restart the units"
  restart_units "$release"
  step="check health"
  check_health "$release"
fi

trap - ERR
remove_old_releases || log "could not remove old releases"
log "deployed $commit"
