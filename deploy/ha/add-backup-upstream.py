#!/usr/bin/env python3
"""Add a backup upstream (dev02) to dev01's AragonRouter nginx site.

Idempotent: running it twice changes nothing. Keeps a timestamped .bak of the
original the first time it changes the file.

The primary entry is given max_fails/fail_timeout so nginx ejects it after a few
failed connections; the backup is only used while every primary is down, which is
exactly the active/passive semantics this deployment wants.
"""

import re
import shutil
import sys
import time

SITE = '/etc/nginx/sites-available/aragon-router-domain'
BACKUP_HOST = '172.17.50.140'
BACKUP_PORT = '8090'
MARKER = '# HA: dev02 standby (see /opt/aragon-router/deploy/ha/README.md)'

NEW_BLOCK = """upstream aragon_router_app {
    # Primary: this host's own gateway. max_fails/fail_timeout make nginx eject it
    # after 3 failed connections for 10s instead of retrying a dead socket on
    # every request.
    server 127.0.0.1:3100 max_fails=3 fail_timeout=10s;

    # Standby: dev02's nginx on :8090, which proxies to its own app on 127.0.0.1:3100.
    # Reached over the private network only. nginx switches here solely when every
    # non-backup server is down, so this is active/passive, not round robin.
    # Caveat: dev02 then serves writes its database will lose on the next sync -
    # promote it (deploy/ha/aragon-ha-promote.sh) if the failover lasts.
    server 172.17.50.140:8090 backup;
    keepalive 32;
}"""


def main() -> int:
    with open(SITE, encoding='utf-8') as handle:
        original = handle.read()

    if BACKUP_HOST in original:
        print('already configured; nothing to do')
        return 0

    pattern = re.compile(r'upstream aragon_router_app\s*\{.*?\n\}', re.S)
    if not pattern.search(original):
        print('ERROR: upstream block not found', file=sys.stderr)
        return 2

    updated = pattern.sub(NEW_BLOCK, original, count=1)

    stamp = time.strftime('%Y%m%d-%H%M%S')
    shutil.copy2(SITE, f'{SITE}.bak-{stamp}')
    with open(SITE, 'w', encoding='utf-8') as handle:
        handle.write(updated)

    print(f'updated; backup at {SITE}.bak-{stamp}')
    return 0


sys.exit(main())
