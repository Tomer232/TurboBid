#!/usr/bin/env bash
# One-time setup of the instance for TurboBid (spec 011, H-1, H-5), run as root from a
# checkout of the repository on the instance:
#
#   sudo deploy/bootstrap.sh
#
# Installs Postgres 16 with pgvector, Caddy, Node.js, uv and the AWS CLI; creates the service
# user, the directories, the database, its roles and extensions; installs the units and the
# proxy configuration. Safe to run again: it is also how a database password is changed.
# Needs the SSM parameters /turbobid/*_DATABASE_PASSWORD set first (infra/README.md).
set -Eeuo pipefail

repo_dir=$(cd "$(dirname "$0")/.." && pwd)
aws_region=${TURBOBID_AWS_REGION:-us-east-1}
service_user=turbobid
min_free_gb=40

log() { echo "[bootstrap] $*" >&2; }

check_free_disk() {
  # Only before the first install: the registry copy itself uses the space later.
  if [[ -d /var/lib/postgresql/16/main ]]; then return; fi
  local free_gb
  free_gb=$(df --output=avail --block-size=1G / | tail -n 1 | tr -d ' ')
  if ((free_gb < min_free_gb)); then
    log "only ${free_gb} GB free on /; TurboBid needs at least ${min_free_gb} GB" \
      "(the registry copy and its indexes). Free space or grow the volume, then run again."
    exit 1
  fi
}

check_web_ports_free() {
  # Caddy takes ports 80 and 443. Anything else listening there must be stopped first.
  local holders
  holders=$(ss -ltnpH '( sport = :80 or sport = :443 )' | grep -v '"caddy"' || true)
  if [[ -n "$holders" ]]; then
    log "ports 80 or 443 are in use by another program; stop it first:"
    echo "$holders" >&2
    exit 1
  fi
}

check_password_login_off() {
  # Port 22 is open to all for the deploy (spec 011 U-11), so only keys may log in.
  # Read the whole output first: `grep -q` in a pipe exits at the first match, sshd then dies of
  # SIGPIPE, and pipefail turns that into a failure.
  local sshd_settings
  sshd_settings=$(sshd -T 2> /dev/null) || sshd_settings=""
  if ! grep -qx 'passwordauthentication no' <<< "$sshd_settings"; then
    log "SSH password login is on; set 'PasswordAuthentication no' for sshd, then run again."
    exit 1
  fi
}

install_packages() {
  apt-get update
  apt-get install -y ca-certificates curl gnupg git python3 postgresql-common \
    debian-keyring debian-archive-keyring apt-transport-https
  # Postgres 16 and pgvector from the PostgreSQL project's own repository.
  /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y
  # Caddy from its official repository.
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key \
    | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt \
    > /etc/apt/sources.list.d/caddy-stable.list
  # Node.js 22, the web app's engine.
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y postgresql-16 postgresql-16-pgvector caddy nodejs
  if ! command -v uv > /dev/null; then
    curl -LsSf https://astral.sh/uv/install.sh \
      | env UV_INSTALL_DIR=/usr/local/bin UV_NO_MODIFY_PATH=1 sh
  fi
  # The AWS CLI reads the SSM parameters at deploy time and uploads the backups.
  if ! command -v aws > /dev/null; then snap install aws-cli --classic; fi
}

create_user_and_directories() {
  if ! id -u "$service_user" > /dev/null 2>&1; then
    useradd --system --create-home --home-dir /var/lib/turbobid --shell /usr/sbin/nologin \
      "$service_user"
  fi
  install -d -o "$service_user" -g "$service_user" -m 0755 /opt/turbobid /opt/turbobid/releases
  install -d -o "$service_user" -g "$service_user" -m 0750 /var/lib/turbobid/registry
  install -d -o root -g root -m 0755 /etc/turbobid
}

read_secret() {
  aws ssm get-parameter --region "$aws_region" --with-decryption \
    --name "/turbobid/$1" --query Parameter.Value --output text
}

configure_postgres() {
  # Only this machine may connect (NF-23.a). The data stays on the instance's EBS volume.
  printf "listen_addresses = 'localhost'\n" > /etc/postgresql/16/main/conf.d/turbobid.conf
  systemctl enable postgresql
  systemctl restart postgresql
  LISTING_DATABASE_PASSWORD=$(read_secret LISTING_DATABASE_PASSWORD) \
    AGENT_DATABASE_PASSWORD=$(read_secret AGENT_DATABASE_PASSWORD) \
    runuser -u postgres -- psql --quiet --dbname=postgres < "$repo_dir/deploy/postgres/setup.sql"
}

install_units_and_proxy() {
  "$repo_dir/deploy/install_configuration.sh" "$repo_dir"
  systemctl enable caddy turbobid-backup.timer
  systemctl restart caddy
  systemctl start turbobid-backup.timer
}

check_free_disk
check_web_ports_free
check_password_login_off
log "installing packages"
install_packages
log "creating the service user and directories"
create_user_and_directories
log "configuring Postgres"
configure_postgres
log "installing the units and the proxy configuration"
install_units_and_proxy
log "done. Next: add the GitHub secrets and merge to main, or run the first deploy by hand" \
  "(infra/README.md)."
