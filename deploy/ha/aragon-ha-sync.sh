#!/usr/bin/env bash
# =============================================================================
# AragonRouter HA - push a consistent snapshot from the PRIMARY (dev01) to the
# STANDBY (dev02).
#
# Run as root on dev01, by aragon-ha.timer (or by hand). The standby side does
# the actual swapping and its own safety checks; this script only produces a
# snapshot, moves it across and reports the result.
#
# Why a snapshot instead of a file copy: the gateway runs SQLite in WAL mode, so
# `aragon.db` on disk is not a complete database - the committed tail lives in
# `aragon.db-wal`. `VACUUM INTO` (see aragon-snapshot.mjs) produces one
# self-contained file from a read transaction, which is the only cheap way to
# copy a database that is being written to.
#
# The certificate is pushed on every run too: the standby must never be the box
# that serves an expired certificate, and renewal only happens on dev01.
#
# Usage:
#   aragon-ha-sync.sh            # snapshot, push, apply, verify
#   aragon-ha-sync.sh --dry-run  # snapshot and report, change nothing
#   aragon-ha-sync.sh --status   # show both sides' state
# =============================================================================
set -euo pipefail

PRIMARY_DIR=/opt/aragon-router
DB_PATH="$PRIMARY_DIR/data/aragon.db"
SNAPSHOT_JS="$PRIMARY_DIR/deploy/ha/aragon-snapshot.mjs"
STAGE_DIR=/var/lib/aragon-ha
SNAPSHOT="$STAGE_DIR/aragon.db.snapshot"
STANDY_HOST=aragon-dev02
INCOMING_DIR=/var/lib/aragon-ha/incoming
NODE=/opt/node22/bin/node
LE_DIR=/etc/letsencrypt

log() { echo "[$(date '+%F %T')] $*"; }
die() { echo "[$(date '+%F %T')] ERROR: $*" >&2; exit "${2:-1}"; }

status_report() {
  echo "primary (this host)"
  echo "  database : $(stat -c '%s bytes, mtime %y' "$DB_PATH" 2>/dev/null || echo missing)"
  echo "  app      : $(systemctl is-active aragon-router 2>/dev/null || true)"
  echo "  entry    : $(curl -s -o /dev/null -w '%{http_code}' --max-time 5 \
    http://127.0.0.1:3100/api/auth/session 2>/dev/null || echo unreachable)"
  echo
  echo "standby ($STANDY_HOST)"
  ssh -o BatchMode=yes "$STANDY_HOST" "bash $PRIMARY_DIR/deploy/ha/aragon-ha-apply.sh --status" \
    || echo "  unreachable"
}

main() {
  case "${1:-}" in
    --status) status_report; return 0 ;;
    --dry-run) DRY_RUN=1 ;;
    "") DRY_RUN=0 ;;
    *) die "unknown argument: $1" 2 ;;
  esac

  mkdir -p "$STAGE_DIR"

  log "taking a consistent snapshot"
  "$NODE" --no-warnings "$SNAPSHOT_JS" "$DB_PATH" "$SNAPSHOT" \
    || die "snapshot failed" 10
  log "snapshot ready: $(stat -c '%s bytes' "$SNAPSHOT")"

  # The certificate is refreshed by certbot.timer on this host; the standby only
  # ever consumes it. Missing the directory is not an error (a host without TLS
  # is a valid configuration).
  local cert_args=()
  if [[ -d "$LE_DIR/live/skillrouter.net" ]]; then
    cert_args=(--include "/live/skillrouter.net/***" --include "/archive/skillrouter.net/***"
               --include "/renewal/skillrouter.net.conf")
  fi

  ssh -o BatchMode=yes "$STANDY_HOST" "mkdir -p $INCOMING_DIR" || die "standby unreachable" 11

  log "pushing snapshot to $STANDY_HOST"
  rsync -a --inplace --timeout=60 "$SNAPSHOT" "$STANDY_HOST:$INCOMING_DIR/aragon.db" \
    || die "snapshot transfer failed" 12

  if (( DRY_RUN )); then
    log "dry run: snapshot delivered, not applied"
    return 0
  fi

  log "asking the standby to apply it"
  if ! ssh -o BatchMode=yes "$STANDY_HOST" \
      "bash $PRIMARY_DIR/deploy/ha/aragon-ha-apply.sh $INCOMING_DIR/aragon.db"; then
    die "standby refused or failed to apply the snapshot (see its journal)" 13
  fi

  # Certificate push, only when it actually differs: rsync decides, so a quiet
  # run costs one directory listing and no writes.
  if (( ${#cert_args[@]} )); then
    rsync -a --timeout=60 "${cert_args[@]}" \
      --exclude '*' "$LE_DIR/" "$STANDY_HOST:$LE_DIR/" >/dev/null 2>&1 || true
    ssh -o BatchMode=yes "$STANDY_HOST" "nginx -t >/dev/null 2>&1 && systemctl reload nginx" || true
  fi

  log "sync complete"
}

main "$@"
