#!/bin/sh
set -eu
command -v gh >/dev/null || { echo 'GitHub CLI is required' >&2; exit 1; }
gh auth status
gh repo view --json nameWithOwner,defaultBranchRef,visibility
