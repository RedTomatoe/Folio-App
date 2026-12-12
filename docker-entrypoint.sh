#!/bin/sh
set -eu

DATA_DIR="${FOLIO_DATA_DIR:-/data}"
INBOX_DIR="${FOLIO_INBOX_DIR:-/data/inbox}"
LIBRARY_DIR="${FOLIO_LIBRARY_DIR:-/data/library}"

mkdir -p "$DATA_DIR" "$INBOX_DIR" "$LIBRARY_DIR"

# When started as root with host bind-mounts, align ownership to the non-root node user
# before dropping privileges.
if [ "$(id -u)" = "0" ]; then
  chown -R node:node "$DATA_DIR" "$INBOX_DIR" "$LIBRARY_DIR"
  exec gosu node "$@"
fi

exec "$@"
