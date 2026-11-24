#!/bin/bash
# Repeat the TCP check N times per address to show whether a connect is *flaky* rather than
# simply refused. A connect that sometimes succeeds and sometimes dies at the 250 ms
# happy-eyeballs attempt timeout is what turns one DNS rotation in three into a failed
# (never-sent) paid POST.
set -u
ROUNDS=${1:-6}
for ip in 180.184.47.154 101.126.13.31 101.126.7.76; do
  ok=0
  fail=0
  total=0
  for _ in $(seq "${ROUNDS}"); do
    start=$(date +%s%3N)
    if timeout 6 bash -c "exec 3<>/dev/tcp/${ip}/443" 2>/dev/null; then
      ok=$((ok + 1))
    else
      fail=$((fail + 1))
    fi
    end=$(date +%s%3N)
    total=$((total + end - start))
  done
  echo "${ip}  rounds=${ROUNDS}  connected=${ok}  failed=${fail}  mean=$((total / ROUNDS)) ms"
done
