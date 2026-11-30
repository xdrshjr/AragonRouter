#!/usr/bin/env bash
# =============================================================================
# AragonRouter HA - apply a received snapshot on the STANDBY (dev02)
#
# Runs as root on dev02. Called by aragon-ha-sync.sh on the primary over SSH,
# after the snapshot file has landed in $INCOMING_DIR. It is also safe to run by
# hand: a second run with the same snapshot is a no-op.
#
# What it refuses to do, and why:
#   * Overwrite a database that holds rows the incoming snapshot does not have.
#     That state means this box served traffic on its own (a promotion nobody
#     reverted, or an operator logged in while the sync was paused). Silently
#     overwriting would destroy the only copy of those rows. It exits 20, leaves
#     a DIVERGED marker and waits for a human.
#   * Run while the PROMOTED marker exists. Once this box has been promoted it
#     owns the data; only a deliberate re-baseline may clear that.
#
# Exit codes: 0 applied or nothing to do, 20 divergence, 21 promoted marker,
#             22 missing snapshot, 23 health check failed, 30 unreadable DB.
#
# Usage:
#   aragon-ha-apply.sh /var/lib/aragon-ha/incoming/aragon.db
#   aragon-ha-apply.sh --status          # print the current standby state
# =============================================================================
set -euo pipefail

STATE_DIR=/var/lib/aragon-ha
MARK_DIVERGED="$STATE_DIR/DIVERGED"
MARK_PROMOTED="$STATE_DIR/PROMOTED"
MARK_LAST_HASH="$STATE_DIR/last-applied.sha256"
APP_DIR=/opt/aragon-router
DB_PATH="$APP_DIR/data/aragon.db"
WAL_PATH="$DB_PATH-wal"
SHM_PATH="$DB_PATH-shm"
NODE=/opt/node22/bin/node
UNIT=aragon-router
# Tables that only ever grow through writes. A standby legitimately has the same
# counts as the primary or fewer (it saw an older snapshot); having MORE is proof
# that it wrote something the primary never saw.
GUARD_TABLES="users api_keys providers model_routes request_logs"

log()  { echo "[$(date '+%F %T')] $*"; }
die()  { echo "[$(date '+%F %T')] ERROR: $*" >&2; exit "${2:-1}"; }

read_counts() {
  # Counts one file, one JSON object on stdout. Read-only: the guard must never
  # be able to change a database it is inspecting.
  local file="$1" table_list=""
  for t in $GUARD_TABLES; do table_list="$table_list,'$t'"; done
  "$NODE" --no-warnings -e "
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1], { readOnly: true });
    const out = {};
    for (const t of process.argv.slice(2)) {
      out[t] = Number(db.prepare('SELECT COUNT(*) AS c FROM ' + t).get().c);
    }
    db.close();
    console.log(JSON.stringify(out));
  " "$file" $GUARD_TABLES
}

health_check() {
  local code
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 \
    "http://127.0.0.1:8090/api/auth/session" || true)
  [[ "$code" == "200" ]]
}

status_report() {
  echo "standby state"
  echo "  app unit        : $(systemctl is-active "$UNIT" 2>/dev/null || true)"
  echo "  database        : $(stat -c '%s bytes, mtime %y' "$DB_PATH" 2>/dev/null || echo missing)"
  echo "  last applied    : $(cat "$MARK_LAST_HASH" 2>/dev/null || echo never)"
  echo "  diverged marker : $([[ -f $MARK_DIVERGED ]] && echo YES || echo no)"
  echo "  promoted marker : $([[ -f $MARK_PROMOTED ]] && echo YES || echo no)"
  echo "  health :8090    : $(curl -s -o /dev/null -w '%{http_code}' --max-time 5 \
    http://127.0.0.1:8090/api/auth/session 2>/dev/null || echo unreachable)"
  echo "  counts          : $(read_counts "$DB_PATH" 2>/dev/null || echo unreadable)"
}

main() {
  if [[ "${1:-}" == "--status" ]]; then status_report; return 0; fi

  local snapshot="${1:-}"
  [[ -n "$snapshot" ]] || die "usage: $0 <snapshot.db> | --status" 2
  [[ -f "$snapshot" ]] || die "snapshot not found: $snapshot" 22
  mkdir -p "$STATE_DIR"

  if [[ -f "$MARK_PROMOTED" ]]; then
    die "this box is marked PROMOTED ($MARK_PROMOTED); refusing to overwrite its data" 21
  fi
  if [[ -f "$MARK_DIVERGED" ]]; then
    die "this box is marked DIVERGED since $(cat "$MARK_DIVERGED"); reconcile by hand, then delete $MARK_DIVERGED" 20
  fi

  local incoming_hash
  incoming_hash=$(sha256sum "$snapshot" | awk '{print $1}')

  # The guard runs *before* the "unchanged snapshot" shortcut on purpose. A
  # standby that served traffic on its own is easy to miss while the primary is
  # idle: the snapshot byte-for-byte matches the last one applied, so a shortcut
  # taken first would report "nothing to do" forever while the divergence sits
  # there. Counts are cheap, so they are always compared.
  if [[ -f "$DB_PATH" ]]; then
    local current_counts incoming_counts
    current_counts=$(read_counts "$DB_PATH") || die "cannot read $DB_PATH" 30
    incoming_counts=$(read_counts "$snapshot") || die "cannot read snapshot" 30
    if ! "$NODE" -e '
      const [current, incoming] = process.argv.slice(1).map((s) => JSON.parse(s));
      const grown = Object.keys(incoming).filter((t) => current[t] > incoming[t]);
      if (grown.length) {
        console.log(grown.map((t) => `${t}: standby ${current[t]} > primary ${incoming[t]}`).join("; "));
        process.exit(1);
      }
    ' "$current_counts" "$incoming_counts"; then
      log "DIVERGENCE: the standby holds rows the primary never saw"
      "$NODE" -e '
        const [current, incoming] = process.argv.slice(1).map((s) => JSON.parse(s));
        for (const t of Object.keys(incoming)) {
          if (current[t] > incoming[t]) console.log(`  ${t}: standby ${current[t]} > primary ${incoming[t]}`);
        }
      ' "$current_counts" "$incoming_counts" >&2
      date '+%F %T' > "$MARK_DIVERGED"
      cat "$current_counts" > "$STATE_DIR/DIVERGED.counts.json" 2>/dev/null || true
      die "refusing to overwrite; resolve by hand then delete $MARK_DIVERGED" 20
    fi
  fi

  if [[ -f "$MARK_LAST_HASH" && "$(cat "$MARK_LAST_HASH")" == "$incoming_hash" ]]; then
    log "snapshot unchanged since last apply ($incoming_hash); nothing to do"
    return 0
  fi

  # The gateway keeps the database file open, so replacing the inode under a
  # running process would leave it writing to an unlinked file: the unit has to
  # be stopped before the swap and started after it.
  log "stopping $UNIT for the swap"
  systemctl stop "$UNIT" || true

  rm -f "$WAL_PATH" "$SHM_PATH"
  install -o aragon -g aragon -m 644 "$snapshot" "$DB_PATH.haircut"
  mv -f "$DB_PATH.haircut" "$DB_PATH"
  rm -f "$WAL_PATH" "$SHM_PATH"

  log "starting $UNIT"
  systemctl start "$UNIT" || die "unit failed to start" 23

  local waited=0
  until health_check; do
    if (( waited >= 30 )); then
      journalctl -u "$UNIT" -n 20 --no-pager >&2 || true
      die "health check did not pass within 30s" 23
    fi
    sleep 1
    waited=$(( waited + 1 ))
  done

  echo "$incoming_hash" > "$MARK_LAST_HASH"
  log "applied $incoming_hash; counts $(read_counts "$DB_PATH")"
}

main "$@"
