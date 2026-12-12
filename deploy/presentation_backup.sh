# Sourced by presentation.sh. Only the postgres OS user connects, over the local socket.
sql() {
  runuser -u postgres -- psql -X -qAt -v ON_ERROR_STOP=1 -d "$1" -c "$2"
}

check_versions() {
  local versions
  step="check 051 migration versions and pending catalogue refresh ($1)"
  versions=$(sql turbobid "SELECT (SELECT version_num FROM agent.alembic_version),
    (SELECT version_num FROM listing.alembic_version),
    (SELECT count(*) FROM listing.badge_catalogue_upgrade)")
  # The only partial states follow agent first, then listing 0028 through 0032.
  case "$1:$versions" in
    before:0004\|0027\|0|before:0005\|002[789]\|0) return 0 ;;
    before:0005\|003[01]\|0) return 0 ;;
    before:0005\|0032\|0|after:0005\|0032\|0) return 0 ;;
    *) return 1 ;;
  esac
}

# Before 0028 there are no retained-history tables. A partial schema is never safe.
check_history() {
  local tables
  tables=$(sql turbobid "SELECT count(*) FROM pg_tables WHERE schemaname='listing'
    AND tablename IN ('history_vehicles','history_listings','history_events',
                      'history_support','history_corrections')")
  if [[ "$tables" == 0 && "$1" == before ]]; then return 0; fi
  [[ "$tables" == 5 ]]
  local retained
  retained=$(sql turbobid "SELECT (SELECT count(*) FROM listing.history_vehicles)
    + (SELECT count(*) FROM listing.history_events)
    + (SELECT count(*) FROM listing.history_support)
    + (SELECT count(*) FROM listing.history_corrections)
    + (SELECT count(*) FROM listing.history_listings WHERE origin <> 'presentation')")
  [[ "$retained" == 0 ]]
}

inventory() {
  sql "$1" "SELECT count(*) FILTER (WHERE status='live'), count(*),
    (SELECT count(*) FROM listing.users), (SELECT count(*) FROM listing.bids),
    (SELECT count(*) FROM listing.documents), (SELECT count(*) FROM listing.facts),
    (SELECT count(*) FROM listing.notifications), (SELECT count(*) FROM listing.outbox)
    FROM listing.listings"
}

check_space() {
  local size data path free
  size=$(sql turbobid "SELECT pg_database_size(current_database())")
  data=$(sql turbobid "SHOW data_directory")
  [[ "$size" =~ ^[1-9][0-9]*$ && "$data" == /* ]]
  # Allow for the dump, restored data and WAL even on a single shared volume.
  for path in "$attempt" "$data"; do
    free=$(df -B1 --output=avail "$path" | awk 'NR == 2 {print $1}')
    [[ "$free" =~ ^[0-9]+$ ]]
    ((free > 3 * size + 1073741824))
  done
}

test_restore() {
  local scratch restored
  scratch="tb051_${attempt##*.}"
  [[ "$scratch" =~ ^tb051_[a-zA-Z0-9]{10}$ ]]
  scratch=${scratch,,}
  log "checking backup in $scratch"
  # A collision fails CREATE. Never reuse, clean or drop a pre-existing database.
  sql postgres "CREATE DATABASE $scratch TEMPLATE template0 ALLOW_CONNECTIONS false"
  sql postgres "REVOKE CONNECT ON DATABASE $scratch FROM PUBLIC"
  sql postgres "ALTER DATABASE $scratch ALLOW_CONNECTIONS true"
  runuser -u postgres -- pg_restore --exit-on-error --dbname="$scratch" < "$attempt/database.dump"
  restored=$(inventory "$scratch")
  [[ "$restored" == "$baseline" ]]
  runuser -u postgres -- dropdb "$scratch"
}

verified_backup() {
  step="check for other database clients and retained history"
  local clients
  clients=$(sql turbobid "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database()
    AND backend_type='client backend' AND pid <> pg_backend_pid()
    HAVING current_setting('port')='5432' AND current_database()='turbobid'")
  [[ "$clients" == 0 ]]
  check_versions before
  step="check retained history and baseline counts"
  check_history before
  baseline=$(inventory turbobid)
  [[ "$baseline" =~ ^[1-9][0-9]*(\|[0-9]+){7}$ ]]
  # A failed migration must not become the accepted baseline on the next run.
  if [[ -f "$backups/pending" ]]; then
    [[ "$(<"$backups/pending")" == "$baseline" ]]
  fi
  step="check space for full dump, restore and WAL"
  check_space
  step="dump and test restore (inspect private attempt log on failure)"
  (umask 077; runuser -u postgres -- pg_dump --format=custom turbobid > "$attempt/database.dump")
  [[ -s "$attempt/database.dump" ]]
  test_restore
  printf '%s\n' "$baseline" > "$attempt/counts"
  ln -f "$attempt/counts" "$backups/pending"
}

check_find_inventory() {
  local available
  step="verify unexpired published inventory for find"
  available=$(sql turbobid "SELECT EXISTS (SELECT FROM listing.listings l
    JOIN listing.users u ON u.id=l.seller_id
    JOIN listing.publications p ON p.listing_id=l.id
    WHERE l.status='live' AND (l.ends_at IS NULL OR l.ends_at > now()))")
  [[ "$available" == t ]]
}

verify_publications() {
  local counts evaluated
  check_history after
  counts=$(inventory turbobid)
  [[ "$counts" == "$baseline" ]]
  evaluated=$(sql turbobid "SELECT count(*) FROM listing.listings l
    JOIN listing.publications p ON p.listing_id=l.id WHERE l.status='live'")
  [[ "$evaluated" == "${baseline%%|*}" ]]
  python3 -c '
import ast, sys
report = ast.literal_eval(sys.stdin.read())
live = int(sys.argv[1])
if (set(report) != {"live", "evaluated", "moved"}
    or not all(type(value) is int for value in report.values())
    or report["live"] != live or report["evaluated"] != live
    or not 0 <= report["moved"] <= live):
    sys.exit(1)
print("Verified shadow counts", report)
' "$evaluated" < "$attempt/shadow"
}
