#!/bin/bash
# Which of the upstream's A records accept a TCP connection from this host?
# Runs on the router host; spends nothing (a bare TCP connect, no TLS, no HTTP).
set -u
for ip in 180.184.47.154 101.126.13.31 101.126.7.76; do
  start=$(date +%s%3N)
  if timeout 6 bash -c "exec 3<>/dev/tcp/${ip}/443" 2>/dev/null; then
    verdict=connected
  else
    verdict=refused-or-dropped
  fi
  end=$(date +%s%3N)
  echo "${ip}  $((end - start)) ms  ${verdict}"
done
