#!/usr/bin/env bash
# MR마다 실행하는 검사 묶음. 하나가 실패해도 나머지를 끝까지 실행해 결과를 한 번에 보여 준다. 레지스트리와 Kafka에 연결할 수 있어야 한다.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
[ -f platform/ojak.js ] || { echo "Restore the commerce workspace with bash examples/commerce/tools/prepare-workspace.sh from the repository root." >&2; exit 1; }
# CI의 서비스 계정. 여기 적힌 비밀 값은 이 예시의 Keycloak에만 있다. 개발자는 이 값 대신 ojak login을 쓴다.
export OJAK_CLIENT_ID=${OJAK_CLIENT_ID:-ojak-ci} OJAK_CLIENT_SECRET=${OJAK_CLIENT_SECRET:-ojak-ci-temp-secret}
export KAFKA_PASSWORD=${KAFKA_PASSWORD:-temp-admin-kafka}
ENVIRONMENT=${1:-prod} FAILED=()
gate() { local name=$1; shift; echo "== $name"; node platform/ojak.js "$@" || FAILED+=("$name"); echo; }
gate "Spec rules and generated code" check
gate "Impact of contract changes" impact --env "$ENVIRONMENT"
gate "Topic and ACL change plan" topics plan
[ ${#FAILED[@]} = 0 ] && { echo "All checks passed."; exit; }
printf 'Failed checks: %s\n' "$(IFS=,; echo "${FAILED[*]}")"
exit 1
