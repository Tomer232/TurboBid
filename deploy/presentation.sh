# First presentation release only (051d). Sourced after building the candidate.
source "$trusted/deploy/presentation_backup.sh"
backups="$config_dir/presentation-backups"
unit_dir=${TURBOBID_UNIT_DIR:-/etc/systemd/system}
proxy_probe="${TURBOBID_RUNTIME_DIR:-/run}/turbobid-proxy-probe"
pause_order=(caddy listing-relay worker web listing-api agent-api)

# Drop-ins survive reboot and installation of the new unit files. Each gate opens
# separately, so worker's Wants= cannot start an unverified API during migration.
gate_units() {
  local unit dir
  rm -f "$proxy_probe"
  for unit in "${pause_order[@]}"; do
    dir="$unit_dir/$unit.service.d"
    install -d -m 0755 "$dir"
    printf '[Unit]\nConditionPathExists=!%s/hold-%s\n' "$config_dir" "$unit" > "$dir/051.conf"
    if [[ "$unit" == caddy ]]; then
      # During activation only this boot may probe the proxy. /run clears on reboot.
      printf 'ConditionPathExists=|!%s/presentation.activating\nConditionPathExists=|%s\n' \
        "$config_dir" "$proxy_probe" >> "$dir/051.conf"
    fi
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

start_relay() {
  local pending sent deadline
  step="identify oldest pending outbox row"
  pending=$(sql turbobid "SELECT id FROM listing.outbox WHERE sent_at IS NULL
    ORDER BY created_at, id LIMIT 1")
  activate listing-relay -
  [[ -n "$pending" ]] || return 0
  step="verify relay sent the oldest pending event"
  [[ "$pending" =~ ^[0-9a-f-]{36}$ ]]
  deadline=$((SECONDS + health_timeout_seconds))
  while true; do
    sent=$(sql turbobid "SELECT sent_at IS NOT NULL FROM listing.outbox WHERE id='$pending'")
    [[ "$sent" == t ]] && return 0
    if ((SECONDS >= deadline)); then return 1; fi
    sleep 1
  done
}

probe_proxy() {
  local config=${TURBOBID_PROXY_CONFIG:-/etc/caddy/Caddyfile}
  step="restrict Caddy to loopback for activation checks"
  # A killed deploy cannot run its EXIT trap. Keep even restarts private until
  # every route passes, including the automatic HTTP redirect listener.
  awk '
    BEGIN { print "{\n  auto_https disable_redirects\n}" }
    { print }
    $0 == "{$SITE_ADDRESS::80} {" { print "  bind 127.0.0.1"; sites++ }
    END { if (sites != 1) exit 1 }
  ' "$trusted/deploy/Caddyfile" > "$attempt/probe.Caddyfile"
  install -m 0644 "$attempt/probe.Caddyfile" "$config"
  touch "$proxy_probe"
  activate caddy -
  check_proxy
  step="switch verified Caddy routes to public listeners"
  systemctl stop caddy
  rm "$proxy_probe"
  touch "$config_dir/hold-caddy"
  install -m 0644 "$trusted/deploy/Caddyfile" "$config"
}

check_proxy() {
  local address base route status deadline=$((SECONDS + health_timeout_seconds))
  local -a resolve=()
  step="verify Caddy routes on loopback with the configured host"
  address=$(sed -n "s/^SITE_ADDRESS='\(.*\)'$/\1/p" "$config_dir/proxy.env")
  if [[ -z "$address" || "$address" == :80 ]]; then
    base=http://127.0.0.1
  else
    [[ "$address" =~ ^[a-zA-Z0-9.-]+$ ]]
    base="https://$address"
    resolve=(--resolve "$address:443:127.0.0.1")
  fi
  for route in /api/listing/healthz /api/agent/healthz /he /en; do
    while true; do
      if status=$(curl --silent --max-time 3 --noproxy '*' --output /dev/null \
        --write-out '%{http_code}' "${resolve[@]}" "$base$route") && [[ "$status" == 200 ]]; then
        break
      fi
      if ((SECONDS >= deadline)); then return 1; fi
      sleep 1
    done
  done
}

activate_release() {
  step="install compatible units behind closed proxy"
  switch_current "$release"
  "$trusted/deploy/install_configuration.sh" "$trusted"
  systemctl enable --quiet agent-api listing-api worker listing-relay web turbobid-backup.timer
  activate agent-api http://127.0.0.1:8002/healthz
  # From here on the compatible processes may legitimately change the inventory.
  rm "$backups/pending"
  activate listing-api http://127.0.0.1:8001/healthz
  activate worker http://127.0.0.1:8004/healthz
  start_relay
  activate web http://127.0.0.1:3000/
  step="verify all services before reopening traffic"
  check_health "$release" 2>> "$attempt/private.log"
  check_find_inventory
  step="commit compatible activation before opening Caddy"
  if [[ -e "$config_dir/presentation.request" ]]; then
    mv "$config_dir/presentation.request" "$config_dir/presentation.live"
  fi
  sync -f "$config_dir"
  probe_proxy
  check_find_inventory
  rm "$config_dir/presentation.activating"
  sync -f "$config_dir"
  activate caddy -
}

cut_over() {
  step="preserve previous release and private settings"
  [[ -d "$previous_release" ]]
  install -d -m 0700 "$backups"
  attempt=$(mktemp -d "$backups/attempt.XXXXXXXXXX")
  printf '%s\n' "$previous_release" > "$attempt/previous"
  install -m 0600 "$config_dir/turbobid.env" "$config_dir/proxy.env" "$attempt/"
  if [[ ! -e "$backups/pinned" ]]; then
    ln "$attempt/previous" "$backups/pinned"
  fi
  step="pause proxy, relay, worker, web and APIs"
  cutover_started=true
  trap 'exit 1' HUP INT TERM
  # ERR and EXIT inherit the failed command's redirections, including private.log.
  exec 8>&2
  trap 'if [[ "$cutover_started" == true ]]; then hold_cutover >&8 2>&8; fi; rm -rf "$candidate"' EXIT
  touch "$config_dir/presentation.activating"
  pause_services
  sync -f "$config_dir"
  verified_backup 2>> "$attempt/private.log"
  step="publish validated presentation settings"
  publish_environment
  local service version
  for service in agent listing; do
    step="migrate $service"
    if [[ "$service" == agent ]]; then version=0005; else version=0030; fi
    release_command "$service" .venv/bin/alembic -c "services/$service/alembic.ini" upgrade "$version" \
      >> "$attempt/private.log" 2>&1
  done
  check_versions after
  step="verify no retained history before shadow"
  check_history after
  step="rebuild shadow publications"
  release_command listing env DISCLOSURE_PUBLICATION=shadow .venv/bin/python \
    -m listing.publication_upgrade > "$attempt/shadow" 2>> "$attempt/private.log"
  step="verify live, evaluated, history, notification and outbox counts"
  verify_publications 2>> "$attempt/private.log"
  check_find_inventory
  activate_release
  cutover_started=false
  trap - HUP INT TERM
}
