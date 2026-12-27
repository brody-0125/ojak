#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
archive=$(npm pack --silent --pack-destination "$tmp")
runtime=$(node runtime/pack.mjs "$tmp")
npm install --prefix "$tmp" --no-fund --no-audit --ignore-scripts "$tmp/$archive" "$runtime"
for package in "$tmp/$archive" "$runtime"; do
  for notice in LICENSE NOTICE THIRD_PARTY_NOTICES.md; do
    tar -xOf "$package" "package/$notice" | cmp "../$notice" -
  done
done
cli="$tmp/node_modules/.bin/ojak"
"$cli" --version
"$cli" can-i-deploy --help
OJAK_TEST_CLI="$cli" node --test test/local-integration.test.js
runtime_name=$(node --input-type=module -e "import {parse} from 'yaml'; import {readFileSync} from 'node:fs'; console.log(parse(readFileSync('policy.yaml', 'utf8')).runtime.typescript.package)")
cd "$tmp"
node --input-type=module -e 'await import(process.argv[1]); await import(process.argv[1] + "/kafka")' "$runtime_name"
