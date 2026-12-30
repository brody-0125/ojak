#!/usr/bin/env bash
# Run from a clean checkout with Docker Compose v2, Node (.nvmrc), npm, curl and GNU timeout.
# Tests use the example ports on loopback. Stop any local Ojak stack before running.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
for tool in node npm curl docker; do
  command -v "$tool" >/dev/null || { echo "Missing command: $tool" >&2; exit 1; }
done
timer=$(command -v timeout || command -v gtimeout) || { echo 'Install GNU coreutils for timeout.' >&2; exit 1; }
docker compose version >/dev/null
endpoint=${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}
[[ "$endpoint" == unix://* ]] || { echo 'Use a local Docker engine with a Unix socket.' >&2; exit 1; }
bash examples/commerce/tools/prepare-workspace.sh
for package in platform platform/seopdari; do
  if [[ ! -f "$package/node_modules/.package-lock.json" || "$package/package-lock.json" -nt "$package/node_modules/.package-lock.json" ]]; then
    "$timer" 300 npm --prefix "$package" ci --ignore-scripts --no-audit --no-fund --include=dev
  fi
done

tmp=$(mktemp -d)
project="ojak-it-$(node -p 'require("node:crypto").randomUUID()')"
: >"$tmp/empty.env"
compose=(docker compose --project-directory "$root/platform/local" --env-file "$tmp/empty.env" -p "$project" -f "$tmp/stack.json" --profile mock)
started=false
cleanup() {
  status=$?
  trap - EXIT INT TERM
  if [[ $started == true ]]; then
    if (( status != 0 )); then
      "${compose[@]}" ps -a >&2 || true
      # The stack contains only temporary example data. Restrict diagnostics to
      # exception class names and stack frames; never dump environment or headers.
      "$timer" 20 "${compose[@]}" logs --no-color --tail 500 registry 2>&1 |
        grep -Eo '[[:alnum:]_.$]+(Exception|Error)|at [[:alnum:]_.$]+\([[:alnum:]_.]+:[0-9]+\)' |
        tail -n 80 >&2 || true
    fi
    "$timer" 120 "${compose[@]}" down --volumes --timeout 10 || status=1
    docker image rm "$project-kkachi:local" >/dev/null 2>&1 || true
  fi
  rm -rf "$tmp"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Inherit the maintained Compose definitions, with a private project name, image tag
# and loopback-only host ports. Keep relative paths based at platform/local.
unset KAFKA_ACCOUNTS REGISTRY_VERSION COMPOSE_PROFILES COMPOSE_FILE COMPOSE_PROJECT_NAME
(cd platform && node --input-type=module - "$project" <<'JS'
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
const stack = parse(readFileSync('local/compose.yml', 'utf8'), { merge: true });
const services = {};
for (const name of ['keycloak','kafka','registry-db','registry-pod','registry','registry-kkachi','seopdari-db','seopdari']) {
  const service = stack.services[name];
  if (!service) throw new Error('Missing compose service: ' + name);
  if (service.ports) service.ports = service.ports.map(port => {
    if (/^127\.0\.0\.1:\d+:\d+$/.test(port)) return port;
    if (!/^\d+:\d+$/.test(port)) throw new Error('Unsupported port mapping for ' + name);
    return '127.0.0.1:' + port;
  });
  services[name] = service;
}
services['registry-kkachi'].image = process.argv[2] + '-kkachi:local';
console.log(JSON.stringify({ services }));
JS
) >"$tmp/stack.json"
"${compose[@]}" config --quiet
started=true
"$timer" 720 "${compose[@]}" up -d --build --wait --wait-timeout 300
for port in 8070 8586; do
  for attempt in {1..90}; do
    if curl --noproxy '*' --max-time 2 -fs "http://127.0.0.1:$port/-/ready" >/dev/null; then break; fi
    if (( attempt == 90 )); then echo "Service on port $port never became ready." >&2; exit 1; fi
    sleep 1
  done
done

# Keep the fixture account, registry, Kafka and local cache independent of the caller.
local_node() {
  "$timer" 240 env -i PATH="$PATH" NODE_OPTIONS=--dns-result-order=ipv4first HOME="$tmp" XDG_CACHE_HOME="$tmp/cache" CI=true \
    REGISTRY_URL=http://127.0.0.1:8070 REGISTRY_GROUP=commerce \
    KEYCLOAK_REALM_URL=http://localhost:8180/realms/platform MOCK_SERVER_URL=http://127.0.0.1:8586 \
    OJAK_CLIENT_ID=ojak-ci OJAK_CLIENT_SECRET=ojak-ci-temp-secret \
    KAFKA_BROKERS=127.0.0.1:9092 KAFKA_USERNAME=admin KAFKA_PASSWORD=temp-admin-kafka \
    node "$@"
}
cd examples/commerce
local_node platform/ojak.js publish
local_node platform/ojak.js topics apply --quiet
local_node platform/local/mock-acls.mjs .
local_node platform/ojak.js mock
local_node platform/ojak.js record-deploy all --env prod --revision integration
local_node platform/ojak.js can-i-deploy order --env prod --json >"$tmp/report.json"
node -e '
const report = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
if (!report.allowed || report.verdict !== "COMPATIBLE" || !(report.checked > 0))
  throw Error("The order deployment must match recorded integrations.");
' "$tmp/report.json"
cd "$root/platform"
local_node --test --test-concurrency=1 --test-timeout=90000 test/cli.test.js
local_node --test --test-concurrency=1 --test-timeout=90000 \
  --test-name-pattern='^(공용 서버는 읽기|API 하나를 읽으면|이벤트를 바꾼 초안이|저장소의 변경 영향|모의 서버를 부른다|도구의 이름|CLI의 search)' \
  --test-reporter=tap test/mcp.test.js | tee "$tmp/mcp.tap"
grep -q '^ok [0-9][0-9]* - 모의 서버를 부른다$' "$tmp/mcp.tap" || {
  echo 'The MCP mock call was skipped or missing.' >&2
  exit 1
}
