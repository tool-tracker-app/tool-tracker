#!/bin/bash
# Forced command. Never evaluate client input or accept a path, host or option.
set -euo pipefail
export LC_ALL=C
command=${SSH_ORIGINAL_COMMAND:-}
if [[ ! $command =~ ^deploy\ ([0-9a-f]{40})\ ([1-9][0-9]{0,11})\ ([0-9a-f]{64})$ ]]; then
  echo "Invalid release request" >&2
  exit 1
fi
exec sudo -n /usr/local/sbin/tool-tracker-release "${BASH_REMATCH[@]:1}"
