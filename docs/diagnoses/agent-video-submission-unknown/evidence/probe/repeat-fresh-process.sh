#!/bin/bash
# Repeat the failure-detail probe in fresh processes, printing the A record each run uses.
# A fresh process gets a fresh DNS answer and a fresh connection pool: exactly the state of
# the router right after an idle period, which is when the production failures happen.
set -u
NODE=/opt/node22/bin/node
PROBE=/tmp/upstream-failure-detail.mjs
for run in 1 2 3 4 5 6; do
  addr=$(getent ahostsv4 ark.cn-beijing.volces.com | head -n 1)
  echo "== run ${run} (${addr}) =="
  "${NODE}" "${PROBE}" 2 2>&1 | tail -n 2
  sleep 2
done
