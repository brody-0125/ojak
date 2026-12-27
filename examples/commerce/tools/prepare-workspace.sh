#!/usr/bin/env bash
# Restore only the known link and executable permissions after extracting an archive.
set -euo pipefail
cd "$(dirname "$0")/.."
target=../../platform
[ -f "$target/ojak.js" ] && [ -f "$target/policy.yaml" ] || {
  echo 'The archive is incomplete. Extract the entire Ojak repository.' >&2
  exit 1
}
if [ -L platform ]; then
  [ "$(readlink platform)" = "$target" ] || {
    echo 'Unexpected platform link. Check examples/commerce/platform before continuing.' >&2
    exit 1
  }
elif [ ! -e platform ]; then
  ln -s "$target" platform
elif [ -f platform ] && printf '%s' "$target" | cmp -s - platform; then
  # Some ZIP extractors and Git with core.symlinks=false store the target as text.
  ln -sf "$target" platform
else
  echo 'Refusing to replace an existing file or directory at examples/commerce/platform.' >&2
  exit 1
fi
for file in tools/*.sh services/spring/gradlew platform/local/*.sh platform/ojak.js ../../.githooks/pre-commit; do
  if [ -f "$file" ] && [ ! -x "$file" ]; then chmod u+x "$file"; fi
done
