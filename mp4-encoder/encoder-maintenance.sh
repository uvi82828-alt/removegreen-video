#!/usr/bin/env bash
set -euo pipefail

# The encoder reads this marker on every request. Mount the same host path into
# the container (or set ENCODER_PAUSE_FILE) so Hermes can reserve the VPS
# without killing in-flight jobs.
PAUSE_FILE="${ENCODER_PAUSE_FILE:-/tmp/removegreen-hermes-in-use}"

case "${1:-}" in
  pause)
    install -D -m 0644 /dev/null "$PAUSE_FILE"
    printf 'encoder paused: %s\n' "$PAUSE_FILE"
    ;;
  resume)
    rm -f "$PAUSE_FILE"
    printf 'encoder resumed\n'
    ;;
  status)
    if [[ -e "$PAUSE_FILE" ]]; then
      printf 'paused (%s)\n' "$PAUSE_FILE"
    else
      printf 'available\n'
    fi
    ;;
  *)
    printf 'Usage: %s {pause|resume|status}\n' "$0" >&2
    exit 2
    ;;
esac
