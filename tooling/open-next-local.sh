#!/bin/sh

set -u

if [ "${HOME_OS_OPEN_NEXT_LOCK_HELD:-}" = "1" ]; then
  exec "$@"
fi

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
repository_root=$(CDPATH= cd -- "$script_dir/.." && pwd)
lock_dir="$repository_root/node_modules/.cache"
lock_file="$lock_dir/home-os-open-next.lock"

mkdir -p "$lock_dir"

if command -v flock >/dev/null 2>&1; then
  flock -n -E 75 "$lock_file" env HOME_OS_OPEN_NEXT_LOCK_HELD=1 "$@"
  status=$?
  if [ "$status" -eq 75 ]; then
    printf '%s\n' "OpenNext output is in use by another local build or Worker." >&2
  fi
  exit "$status"
fi

if command -v lockf >/dev/null 2>&1; then
  lockf -k -t 0 "$lock_file" env HOME_OS_OPEN_NEXT_LOCK_HELD=1 "$@"
  status=$?
  if [ "$status" -eq 75 ]; then
    printf '%s\n' "OpenNext output is in use by another local build or Worker." >&2
  fi
  exit "$status"
fi

printf '%s\n' "OpenNext coordination requires the system lockf or flock utility." >&2
exit 69
