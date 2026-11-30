#!/usr/bin/env bash
# =============================================================================
# AragonRouter HA - promote the STANDBY (dev02) to primary
#
# Run as root on dev02 during a failover. It makes this box the owner of the
# data: the background passes are switched back on (the standby runs them off,
# see standby.env) and a PROMOTED marker is written so the replication job can
# never overwrite this database again by accident.
#
# Order matters. Fence the old primary FIRST:
#   on dev01:  sudo bash /opt/aragon-router/deploy/ha/aragon-ha-fence.sh
# Otherwise a revived dev01 keeps pushing snapshots - or, worse, starts serving
# writes the promoted box will never see.
#
# What this script does NOT do: change DNS, the load balancer, or the security
# group. Those are console actions; the runbook lists them.
#
# Usage:
#   aragon-ha-promote.sh --yes    # required flag: this is a deliberate act
# =============================================================================
set -euo pipefail

STATE_DIR=/var/lib/aragon-ha
MARK_PROMOTED="$STATE_DIR/PROMOTED"
MARK_DIVERGED="$STATE_DIR/DIVERGED"
APP_DIR=/opt/aragon-router
ENV_FILE="$APP_DIR/.env.local"
UNIT=aragon-router

log() { echo "[$(date '+%F %T')] $*"; }
die() { echo "[$(date '+%F %T')] ERROR: $*" >&2; exit "${2:-1}"; }

main() {
  [[ "${1:-}" == "--yes" ]] || die "refusing to promote without --yes (this changes who owns the data)" 2

  if [[ -f "$MARK_PROMOTED" ]]; then
    log "already promoted; nothing to do"
    return 0
  fi
  # A diverged standby holds rows nobody has reconciled. Promoting it would make
  # those rows authoritative without anyone having decided that is correct.
  [[ -f "$MARK_DIVERGED" ]] && die "this box is marked DIVERGED; reconcile before promoting" 3
  [[ -f "$ENV_FILE" ]] || die "$ENV_FILE missing" 4

  log "switching the background passes back on"
  # The standby fragment has these as bare `KEY=off` lines; rewrite them to `on`
  # instead of deleting them, so the file keeps documenting why they were off.
  sed -i 's/^CREDENTIAL_PATROL=off$/CREDENTIAL_PATROL=on/; s/^AIRPORT_PATROL=off$/AIRPORT_PATROL=on/' "$ENV_FILE"
  grep -qE '^CREDENTIAL_PATROL=on$' "$ENV_FILE" || die "could not re-enable CREDENTIAL_PATROL" 5
  grep -qE '^AIRPORT_PATROL=on$' "$ENV_FILE" || die "could not re-enable AIRPORT_PATROL" 5

  date '+%F %T' > "$MARK_PROMOTED"
  log "restarting $UNIT as primary"
  systemctl restart "$UNIT" || die "unit failed to restart" 6

  local waited=0
  until [[ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 http://127.0.0.1:8090/api/auth/session || true)" == "200" ]]; do
    (( waited >= 30 )) && die "health check did not pass within 30s" 6
    sleep 1
    waited=$(( waited + 1 ))
  done

  log "promoted. Remaining steps are console actions, see deploy/ha/README.md:"
  log "  1. point the load balancer / DNS at this host (47.82.166.177)"
  log "  2. keep dev01 fenced until it has been re-baselined from this box"
}

main "$@"
