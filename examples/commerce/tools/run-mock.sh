#!/usr/bin/env bash
# 예시의 스펙으로 모의 서버와 계약 시험을 띄운다. tools/run-local.sh로 인프라를 띄운 뒤에 실행한다.
set -euo pipefail
cd "$(dirname "$0")/.." || exit 1
[ -f platform/ojak.js ] || { echo "Restore the commerce workspace with bash examples/commerce/tools/prepare-workspace.sh from the repository root." >&2; exit 1; }
COMPOSE_FILE="$PWD/docker-compose.infra.yml" exec platform/local/mock.sh .
