#!/bin/sh
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
repo_root=$(git -C "$script_dir" rev-parse --show-toplevel 2>/dev/null) || {
  printf '%s\n' 'ZIP export failed: run this command from a Git checkout.' >&2
  exit 1
}
output_dir="$repo_root/zip"
output_file="$output_dir/home-os.zip"
head_sha=$(git -C "$repo_root" rev-parse --verify HEAD 2>/dev/null) || {
  printf '%s\n' 'ZIP export failed: HEAD is unavailable.' >&2
  exit 1
}

if ! git -C "$repo_root" diff --quiet HEAD --; then
  printf '%s\n' 'ZIP export failed: commit or discard tracked changes before exporting HEAD.' >&2
  exit 1
fi

for command_name in git tar find awk zip unzip mktemp gitleaks mkdir rm mv wc tr chmod; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    printf 'ZIP export failed: required command is unavailable: %s\n' "$command_name" >&2
    exit 1
  fi
done

mkdir -p "$output_dir"
stage_dir=$(mktemp -d "${TMPDIR:-/tmp}/home-os-zip.XXXXXX") || {
  printf '%s\n' 'ZIP export failed: could not create a temporary staging directory.' >&2
  exit 1
}
temporary_zip=''
cleanup() {
  if [ -n "$temporary_zip" ]; then
    rm -f "$temporary_zip"
  fi
  rm -rf "$stage_dir"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

mkdir "$stage_dir/repository"
if ! git -C "$repo_root" archive --format=tar "$head_sha" > "$stage_dir/repository.tar" 2>/dev/null; then
  printf '%s\n' 'ZIP export failed: could not read the committed repository snapshot.' >&2
  exit 1
fi
if ! tar -xf "$stage_dir/repository.tar" -C "$stage_dir/repository" 2>/dev/null; then
  printf '%s\n' 'ZIP export failed: could not stage the committed repository snapshot.' >&2
  exit 1
fi
rm -f "$stage_dir/repository.tar"

# Keep only source-controlled examples; local dotenv files and Neon context are private.
find "$stage_dir/repository" -type d \( \
  -name .git -o -name .neon -o -name node_modules -o -name dist -o \
  -name .next -o -name .open-next -o -name out -o -name .vercel -o \
  -name coverage -o -name .wrangler -o -name .cache -o -name .turbo -o \
  -name test-results -o -name playwright-report -o -path '*/.husky/_' -o \
  -path '*/zip' \
\) -prune -exec rm -rf {} \;
find "$stage_dir/repository" -type f \( \
  -name .neon -o -name .env -o -name '.env.*' -o -name '.dev.vars' -o \
  -name '.dev.vars.*' -o -name '*.pem' -o -name '*.key' -o -name '*.p12' -o \
  -name '*.pfx' -o -name '*.p8' -o -name '*.crt' -o -name '*.cer' -o \
  -name '*.sqlite' -o -name '*.sqlite3' -o -name '*.db' -o -name '*.dump' -o \
  -name '*.zip' -o -name '*.tar' -o -name '*.tar.gz' -o -name '*.tgz' -o \
  -name '*.log' -o -name '*.tsbuildinfo' \
\) ! -name '*.example' -delete

if ! gitleaks dir --redact=100 --no-banner --no-color "$stage_dir/repository" >/dev/null 2>&1; then
  printf '%s\n' 'ZIP export failed: secret scan failed or found a candidate; the previous archive was left untouched.' >&2
  exit 1
fi

temporary_zip=$(mktemp "$output_dir/.home-os.XXXXXX.zip") || {
  printf '%s\n' 'ZIP export failed: could not create a temporary archive beside the output.' >&2
  exit 1
}
rm -f "$temporary_zip"
if ! (cd "$stage_dir/repository" && zip -X -q -r "$temporary_zip" .) >/dev/null 2>&1; then
  printf '%s\n' 'ZIP export failed: archive creation failed; the previous archive was left untouched.' >&2
  exit 1
fi
if ! unzip -tqq "$temporary_zip" >/dev/null 2>&1; then
  printf '%s\n' 'ZIP export failed: archive integrity check failed; the previous archive was left untouched.' >&2
  exit 1
fi

archive_list="$stage_dir/archive-list"
if ! unzip -Z1 "$temporary_zip" > "$archive_list" 2>/dev/null || \
  ! awk '
    /(^|\/)(\.git|\.neon|node_modules|dist|\.next|\.open-next|out|\.vercel|coverage|\.wrangler|\.cache|\.turbo|test-results|playwright-report|zip)(\/|$)/ { bad=1 }
    /(^|\/)\.husky\/_($|\/)/ { bad=1 }
    /(^|\/)\.env($|\.)/ && $0 !~ /\.example$/ { bad=1 }
    /(^|\/)\.dev\.vars/ { bad=1 }
    /\.(pem|key|p12|pfx|p8|crt|cer|sqlite|sqlite3|db|dump|zip|tar|tgz|log|tsbuildinfo)$/ { bad=1 }
    /\.tar\.gz$/ { bad=1 }
    END { exit bad }
  ' "$archive_list"; then
  printf '%s\n' 'ZIP export failed: archive contains a prohibited path; the previous archive was left untouched.' >&2
  exit 1
fi

chmod 600 "$temporary_zip"
if ! mv -f "$temporary_zip" "$output_file"; then
  printf '%s\n' 'ZIP export failed: could not publish the validated archive.' >&2
  exit 1
fi
temporary_zip=''

entry_count=$(wc -l < "$archive_list" | tr -d ' ')
archive_size=$(wc -c < "$output_file" | tr -d ' ')
printf 'Created %s from HEAD %s (%s entries, %s bytes).\n' \
  "$output_file" "${head_sha%${head_sha#????????????}}" "$entry_count" "$archive_size"
