#!/usr/bin/env bash
# 모의 서버와 계약 시험을 띄우고, 스펙의 예시를 모의 서버에 올린다. 사용법: platform/local/mock.sh [specs가 있는 폴더]
set -euo pipefail
PLATFORM=$(cd "$(dirname "$0")/.." && pwd)
export COMPOSE_FILE=${COMPOSE_FILE:-$PLATFORM/local/compose.yml}
cd "${1:-.}"
[ -d specs ] || { echo "There is no specs folder here: $PWD. Give the folder that has specs, such as the top folder of this repository."; exit 1; }
# CI의 서비스 계정. 여기 적힌 비밀 값은 이 예시의 Keycloak에만 있다. 개발자는 이 값 대신 ojak login을 쓴다.
export OJAK_CLIENT_ID=${OJAK_CLIENT_ID:-ojak-ci} OJAK_CLIENT_SECRET=${OJAK_CLIENT_SECRET:-ojak-ci-temp-secret}
export MOCK_SERVER_URL=${MOCK_SERVER_URL:-http://localhost:8586}
[ "$PLATFORM/seopdari/node_modules/.package-lock.json" -nt "$PLATFORM/seopdari/package-lock.json" ] || npm --prefix "$PLATFORM/seopdari" ci --omit=dev --ignore-scripts --silent
docker compose --progress quiet --profile mock up -d seopdari-db seopdari
# 권한을 주는 Kafka 관리자 계정도 local/compose.yml에만 있다. 셸에 다른 Kafka의 값이 있어도 쓰지 않는다.
env -u KAFKA_SASL_MECHANISM -u KAFKA_SSL -u KAFKA_CA_FILE KAFKA_BROKERS=localhost:9092 KAFKA_USERNAME=admin KAFKA_PASSWORD=temp-admin-kafka node "$PLATFORM/local/mock-acls.mjs" .
for i in $(seq 60); do curl -fs "$MOCK_SERVER_URL/-/ready" >/dev/null && break; [ "$i" = 60 ] && { echo "The mock server did not start. See: docker compose -f $COMPOSE_FILE logs seopdari"; exit 1; }; sleep 1; done
node "$PLATFORM/ojak.js" mock
echo "Mock server: $MOCK_SERVER_URL"
