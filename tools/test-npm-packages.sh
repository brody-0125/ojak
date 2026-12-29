#!/usr/bin/env bash
# Install both release archives without resolving either Ojak package from a registry.
set -euo pipefail
cd "$(dirname "$0")/.."
out=$(cd "${1:-release/npm}" && pwd)
version=$(node -p "require('./platform/package.json').version")
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
tar -tzf "$out/ojak-cli-$version.tgz" > "$tmp/cli-files"
if grep -q '^package/runtime/node/' "$tmp/cli-files"; then
  echo 'The CLI archive contains a copy of the separately distributed Node runtime.' >&2
  exit 1
fi
npm install --prefix "$tmp" --no-audit --no-fund --ignore-scripts \
  "$out/ojak-cli-$version.tgz" "$out/ojak-runtime-$version.tgz"
cli="$tmp/node_modules/.bin/ojak"
[[ $("$cli" --version) == "$version" ]]
# The integration harness runs the source Seopdari HTTP application as a local fixture.
# Install its locked test dependencies here, not in the distributed CLI.
npm --prefix platform/seopdari ci --no-audit --no-fund --ignore-scripts --include=dev
OJAK_TEST_CLI="$cli" node --test platform/test/local-integration.test.js
cd "$tmp"
node --input-type=module - "$version" <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { policy } from './node_modules/@ojak/cli/lib/policy.js';
import { traceparent } from '@ojak/runtime';
import '@ojak/runtime/kafka';
const version = process.argv[2];
assert.match(traceparent(), /^00-[a-f0-9]{32}-[a-f0-9]{16}-01$/);
for (const name of ['cli','runtime']) {
  const pkg = JSON.parse(readFileSync('node_modules/@ojak/' + name + '/package.json'));
  assert.equal(pkg.name, '@ojak/' + name);
  assert.equal(pkg.version, version);
  assert.equal(pkg.publishConfig.access, 'public');
  assert.equal(pkg.private, undefined);
  assert.equal(pkg.scripts, undefined);
}
assert.equal(policy.runtime.typescript.package, '@ojak/runtime');
assert.equal(policy.runtime.java.artifact, 'com.github.brody-0125:ojak');
assert.equal(policy.runtime.java.version, 'v' + version);
assert.equal(policy.runtime.go.package, 'github.com/brody-0125/ojak/platform/runtime/go');
assert.equal(policy.runtime.rust.registry, 'crates-io');
assert.equal(policy.runtime.rust.kafka, 'ojak_kafka');
assert.equal(policy.runtime.rust.http, 'ojak_http');
JS
