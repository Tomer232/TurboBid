# First presentation release only (051d). Sourced after building the candidate.
source "$release/deploy/presentation_backup.sh"
backups="$config_dir/presentation-backups"
unit_dir=${TURBOBID_UNIT_DIR:-/etc/systemd/system}
pause_order=(caddy listing-relay worker web listing-api agent-api)

# Drop-ins survive reboot and installation of the new unit files. Each gate opens
# separately, so worker's Wants= cannot start an unverified API during migration.
gate_units() {
  local unit dir
  for unit in "${pause_order[@]}"; do
    dir="$unit_dir/$unit.service.d"
    install -d -m 0755 "$dir"
    printf '[Unit]\nConditionPathExists=!%s/hold-%s\n' "$config_dir" "$unit" > "$dir/051.conf"
    touch "$config_dir/hold-$unit"
  done
  systemctl daemon-reload
}

hold_cutover() {
  trap - HUP INT TERM
  set +e
  log "FAILED at step: $step"
  log "Cutover incomplete. Keep traffic, relay and consumers stopped. Verify all six units."
  log "Preserve $attempt, current, database and queue. Never restart old consumers."
  log "Inspect private logs and pending counts, correct the cause and rerun compatible Deploy."
  gate_units
  local unit
  for unit in "${pause_order[@]}"; do
    systemctl stop "$unit" || log "MANUAL STOP REQUIRED for $unit"
  done
}

pause_services() {
  local unit state
  gate_units
  for unit in "${pause_order[@]}"; do
    systemctl stop "$unit"
    state=$(systemctl show "$unit" -p ActiveState --value)
    [[ "$state" == inactive ]]
  done
}

release_command() {
  local service=$1
  shift
  (cd "$release" && as_service_user env TURBOBID_ENVIRONMENT_FILE="$config_dir/turbobid.env" \
    deploy/with_environment.sh "$service" "$@")
}

activate() {
  local unit=$1 url=$2 deadline=$((SECONDS + health_timeout_seconds))
  step="start and verify $unit"
  rm "$config_dir/hold-$unit"
  systemctl start "$unit"
  until systemctl is-active --quiet "$unit" && {
    [[ "$url" == - ]] || curl --fail --silent --max-time 2 --output /dev/null "$url"
  }; do
    if ((SECONDS >= deadline)); then return 1; fi
    sleep 1
  done
}

activate_release() {
  step="install compatible units behind closed proxy"
  switch_current "$release"
  "$release/deploy/install_configuration.sh" "$release"
  systemctl enable --quiet agent-api listing-api worker listing-relay web turbobid-backup.timer
  activate agent-api http://127.0.0.1:8002/healthz
  # From here on the compatible processes may legitimately change the inventory.
  rm "$backups/pending"
  activate listing-api http://127.0.0.1:8001/healthz
  activate worker http://127.0.0.1:8004/healthz
  activate listing-relay -
  activate web http://127.0.0.1:3000/
  step="verify all services before reopening traffic"
  check_health "$release" 2>> "$attempt/private.log"
  activate caddy -
  mv "$config_dir/presentation.request" "$config_dir/presentation.live"
}

cut_over() {
  step="preserve previous release and private settings"
  [[ -d "$previous_release" ]]
  install -d -m 0700 "$backups"
  attempt=$(mktemp -d "$backups/attempt.XXXXXXXXXX")
  printf '%s\n' "$previous_release" > "$attempt/previous"
  install -m 0600 "$config_dir/turbobid.env" "$config_dir/proxy.env" "$attempt/"
  step="pause proxy, relay, worker, web and APIs"
  cutover_started=true
  trap 'exit 1' HUP INT TERM
  # ERR and EXIT inherit the failed command's redirections, including private.log.
  exec 8>&2
  trap 'if [[ "$cutover_started" == true ]]; then hold_cutover >&8 2>&8; fi; rm -rf "$candidate"' EXIT
  pause_services
  verified_backup 2>> "$attempt/private.log"
  step="publish validated presentation settings"
  publish_environment
  local service
  for service in agent listing; do
    step="migrate $service"
    release_command "$service" .venv/bin/alembic -c "services/$service/alembic.ini" upgrade head \
      >> "$attempt/private.log" 2>&1
  done
  step="verify no retained history before shadow"
  check_history after
  step="rebuild shadow publications"
  release_command listing env DISCLOSURE_PUBLICATION=shadow .venv/bin/python \
    -m listing.publication_upgrade > "$attempt/shadow" 2>> "$attempt/private.log"
  step="verify live, evaluated, history, notification and outbox counts"
  verify_publications 2>> "$attempt/private.log"
  activate_release
  cutover_started=false
  trap - HUP INT TERM
}
