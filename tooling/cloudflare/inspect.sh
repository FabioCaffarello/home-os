#!/bin/sh
set -eu
command -v pnpm >/dev/null || { echo 'pnpm is required' >&2; exit 1; }
pnpm exec wrangler --version
printf '%s\n' 'Remote resource inspection requires an explicit target and authorization.'
