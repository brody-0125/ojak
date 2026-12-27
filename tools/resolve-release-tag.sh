#!/usr/bin/env bash
# Resolve the exact release commit from a full checkout of the main branch.
set -euo pipefail
tag=${1:-}
if [[ ! $tag =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ || ${#tag} -gt 128 ]]; then
  echo 'Supply an existing release tag in the form vX.Y.Z.' >&2
  exit 1
fi
revision=$(git rev-parse --verify "refs/tags/$tag^{commit}")
git merge-base --is-ancestor "$revision" refs/remotes/origin/main || {
  echo "$tag must point to a commit on main." >&2
  exit 1
}
for manifest in platform/package.json platform/seopdari/package.json; do
  version=$(git show "$revision:$manifest" | python3 -c 'import json,sys; print(json.load(sys.stdin)["version"])')
  [[ "$tag" == "v$version" ]] || { echo "$manifest has version $version at $tag." >&2; exit 1; }
done
printf '%s\n' "$revision"
