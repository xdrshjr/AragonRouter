#!/usr/bin/env bash
# =============================================================================
# AragonRouter HA - one release, both boxes
#
# The update procedure asked for: build once on the primary, hand the exact same
# artifact to the standby, restart the standby first. Building twice on two
# boxes means two chances to get a different tree, and the standby is the box
# nobody looks at until it is the only one left.
#
# Order of restarts is deliberate: standby first (it serves no traffic, so a bad
# build fails there and not in front of users), then the primary. If the standby
# fails its health check the script stops before touching the primary.
#
# Sources are expected to be on disk already - this deployment is not a git
# checkout. Copy the tree over first (see deploy/ha/README.md), then:
#
#   sudo bash /opt/aragon-router/deploy/ha/aragon-ha-release.sh
#   sudo bash /opt/aragon-router/deploy/ha/aragon-ha-release.sh --skip-tests
#   sudo bash /opt/aragon-router/deploy/ha/aragon-ha-release.sh --no-build
#   sudo bash /opt/aragon-router/deploy/ha/aragon-ha-release.sh --dry-run
# =============================================================================
set -euo pipefail

PROJECT_DIR=/opt/aragon-router
RUN_USER=aragon
RUN_GROUP=aragon
NODE_BIN=/opt/node22/bin/node
NPM_BIN=/opt/node22/bin/npm
PATH_DIRS=/opt/node22/bin:/usr/local/bin:/usr/bin:/bin
APP_PORT=3100
STANDY_HOST=aragon-dev02

SKIP_TESTS=false
NO_BUILD=false
DRY_RUN=false
for arg in "$@"; do
  case "$arg" in
    --skip-tests) SKIP_TESTS=true ;;
    --no-build)   NO_BUILD=true ;;
    --dry-run)    DRY_RUN=true ;;
    -h|--help)    sed -n '2,22p' "$0"; exit 0 ;;
    *) echo "Unknown argument: $arg" >&2; exit 1 ;;
  esac
done

log() { echo "[$(date '+%F %T')] $*"; }
die() { echo "[$(date '+%F %T')] ERROR: $*" >&2; exit "${2:-1}"; }

run_as_app() {
  sudo -u "$RUN_USER" env PATH="$PATH_DIRS" HOME="$PROJECT_DIR" "$@"
}

wait_ready() {
  local host="$1" port="$2" waited=0 code
  until [[ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 \
      "http://$host:$port/api/auth/session" 2>/dev/null || true)" == "200" ]]; do
    (( waited >= 60 )) && return 1
    sleep 1
    waited=$(( waited + 1 ))
  done
  return 0
}

build() {
  if [[ -d $PROJECT_DIR/.next ]]; then
    rm -rf "$PROJECT_DIR/.next.previous"
    cp -r "$PROJECT_DIR/.next" "$PROJECT_DIR/.next.previous"
    log "previous build kept at .next.previous"
  fi

  log "typecheck"
  run_as_app "$NPM_BIN" run typecheck || die "typecheck failed; nothing was restarted"

  if [[ "$SKIP_TESTS" == false ]]; then
    log "unit tests"
    run_as_app "$NPM_BIN" test || log "WARN: some tests failed; continuing (see output above)"
  fi

  log "next build"
  if ! run_as_app "$NPM_BIN" run build; then
    [[ -d $PROJECT_DIR/.next.previous ]] && { rm -rf "$PROJECT_DIR/.next"; mv "$PROJECT_DIR/.next.previous" "$PROJECT_DIR/.next"; }
    die "build failed"
  fi
  chown -R "$RUN_USER:$RUN_GROUP" "$PROJECT_DIR/.next"
  rm -rf "$PROJECT_DIR/.next.previous"
  log "build complete (BUILD_ID $(cat "$PROJECT_DIR/.next/BUILD_ID"))"
}

distribute() {
  # The standby must run byte-identical runtime, dependencies and build output.
  # /data, /.env.local, /.config, /logs, /ops and /deploy belong to the box, not
  # to the release. The excludes are anchored with a leading slash on purpose: an
  # unanchored 'data/' also matches node_modules/caniuse-lite/data and silently
  # strips it, which shows up as "Cannot find module '../../data/browsers'".
  log "distributing the build to $STANDY_HOST"
  rsync -a --delete "$PROJECT_DIR/.next/" "$STANDY_HOST:$PROJECT_DIR/.next/" \
    || die "artifact transfer failed" 20
  rsync -a --delete "$PROJECT_DIR/node_modules/" "$STANDY_HOST:$PROJECT_DIR/node_modules/" \
    || die "dependency transfer failed" 21
  rsync -a --delete \
    --exclude '/data/' --exclude '/.env.local' --exclude '/.config/' \
    --exclude '/logs/' --exclude '/ops/' --exclude '/deploy/' --exclude '/.next/' \
    "$PROJECT_DIR/" "$STANDY_HOST:$PROJECT_DIR/" || die "source transfer failed" 22

  ssh -o BatchMode=yes "$STANDY_HOST" \
    "chown -R $RUN_USER:$RUN_GROUP $PROJECT_DIR/.next $PROJECT_DIR/node_modules $PROJECT_DIR/src $PROJECT_DIR/public 2>/dev/null || true" \
    || log "WARN: could not fix ownership on the standby"
}

restart_standby() {
  log "restarting the standby first"
  ssh -o BatchMode=yes "$STANDY_HOST" "systemctl restart aragon-router" \
    || die "standby restart failed" 30
  local waited=0
  until ssh -o BatchMode=yes "$STANDY_HOST" "test \"\$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://127.0.0.1:8090/api/auth/session)\" = 200" 2>/dev/null; do
    (( waited >= 60 )) && {
      ssh -o BatchMode=yes "$STANDY_HOST" "journalctl -u aragon-router -n 30 --no-pager" >&2 || true
      die "standby did not become ready; the primary was NOT touched" 31
    }
    sleep 1
    waited=$(( waited + 1 ))
  done
  log "standby is ready (BUILD_ID $(ssh -o BatchMode=yes "$STANDY_HOST" "cat $PROJECT_DIR/.next/BUILD_ID"))"
}

restart_primary() {
  log "restarting the primary"
  systemctl restart aragon-router || die "primary restart failed" 40
  wait_ready 127.0.0.1 "$APP_PORT" || {
    journalctl -u aragon-router -n 30 --no-pager >&2 || true
    die "primary did not become ready in 60s" 41
  }
  log "primary is ready"
}

main() {
  [[ "$(id -u)" -eq 0 ]] || die "run with sudo" 2
  cd "$PROJECT_DIR"

  idle=$([[ "$NO_BUILD" == true ]] && echo true || echo false)

  if [[ "$DRY_RUN" == true ]]; then
    log "dry run: build=$([[ $idle == true ]] && echo skipped || echo yes), target=$STANDY_HOST"
    log "current BUILD_ID $(cat "$PROJECT_DIR/.next/BUILD_ID" 2>/dev/null || echo missing)"
    return 0
  fi

  [[ "$idle" == false ]] && build
  distribute
  restart_standby
  restart_primary

  log "release done"
  log "  primary : $(systemctl is-active aragon-router) BUILD_ID $(cat "$PROJECT_DIR/.next/BUILD_ID")"
  log "  standby : $(ssh -o BatchMode=yes "$STANDY_HOST" 'systemctl is-active aragon-router') BUILD_ID $(ssh -o BatchMode=yes "$STANDY_HOST" "cat $PROJECT_DIR/.next/BUILD_ID")"
  log "  public  : $(curl -sk -o /dev/null -w '%{http_code}' --max-time 10 https://www.skillrouter.net/api/auth/session)"
}

main "$@"
