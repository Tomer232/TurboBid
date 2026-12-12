#!/usr/bin/env bash
# Installs the systemd units and the reverse proxy configuration of one release (spec 011,
# H-1), so what runs on the instance is what is in git. Used by bootstrap.sh and by every
# deploy, and again by a rollback with the previous release. Run as root.
#
#   install_configuration.sh <release directory>
set -Eeuo pipefail

release_dir=${1:?usage: install_configuration.sh <release directory>}
unit_dir=${TURBOBID_UNIT_DIR:-/etc/systemd/system}
proxy_config=${TURBOBID_PROXY_CONFIG:-/etc/caddy/Caddyfile}
config_dir=${TURBOBID_CONFIG_DIR:-/etc/turbobid}

caddy validate --adapter caddyfile --config "$release_dir/deploy/Caddyfile"

install -m 0644 "$release_dir"/deploy/systemd/*.service "$release_dir"/deploy/systemd/*.timer \
  "$unit_dir/"
install -d "$unit_dir/caddy.service.d"
install -m 0644 "$release_dir/deploy/systemd/caddy.service.d/turbobid.conf" \
  "$unit_dir/caddy.service.d/"
install -m 0644 "$release_dir/deploy/Caddyfile" "$proxy_config"
install -m 0700 "$release_dir/deploy/backup.sh" "$config_dir/backup.sh"

systemctl daemon-reload
