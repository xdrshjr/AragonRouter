#!/usr/bin/env bash
# =============================================================================
# AragonRouter HA - fence the PRIMARY (dev01) after a failover
#
# Run as root on dev01 the moment dev02 has been promoted - and also on any
# reboot of dev01 while it is fenced, which is why the fence disables the units
# instead of only stopping them.
#
# Why fencing is not optional in this design: the two boxes keep independent
# SQLite files. An unfenced dev01 would
#   * keep pushing snapshots onto the promoted dev02, and
#   * answer requests with rows the promoted box never wrote,
# so the same account would see two different worlds minutes apart. A fenced
# box serves nothing and replicates nothing: it is inert until it is
# re-baselined from the current primary.
#
# Re-baseline (do this when dev01 is healthy again):
#   on dev02 (current primary):
#       sudo bash /opt/aragon-router/deploy/ha/aragon-ha-sync.sh --status
#   then push one snapshot to the fenced box and start it as standby again:
#       sudo rsync -a /var/lib/aragon-ha/aragon.db.snapshot aragon-dev01:/var/lib/aragon-ha/incoming/aragon.db
#       sudo ssh aragon-dev01 'bash /opt/aragon-router/deploy/ha/aragon-ha-apply.sh /var/lib/aragon-ha/incoming/aragon.db'
#       sudo ssh aragon-dev01 'systemctl enable --now aragon-router aragon-ha.timer'
#   (dev01 must also be flipped back to standby flags: CREDENTIAL_PATROL=off,
#    AIRPORT_PATROL=off, and must NOT carry a PROMOTED marker.)
#
# Usage:
#   aragon-ha-fence.sh --yes
# =============================================================================
set -euo pipefail

log() { echo "[$(date '+%F %T')] $*"; }
die() { echo "[$(date '+%F %T')] ERROR: $*" >&2; exit "${2:-1}"; }

main() {
  [[ "${1:-}" == "--yes" ]] || die "refusing to fence without --yes" 2

  log "stopping the replication timer (no more snapshots to the standby)"
  systemctl disable --now aragon-ha.timer 2>/dev/null || true

  log "stopping and disabling the gateway so it cannot serve stale rows"
  systemctl disable --now aragon-router 2>/dev/null || true

  date '+%F %T' > /var/lib/aragon-ha/FENCED

  log "fenced. This box will stay inert across reboots until it is re-baselined."
  log "See the header of this file for the re-baseline procedure."
}

main "$@"
