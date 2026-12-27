#!/usr/bin/env bash
# TLS와 인증 방식의 조합 8가지로 ojak과 네 언어의 서비스가 연결되는지 시험한다.
# 먼저 tools/run-local.sh로 인프라를 띄우고 서비스를 빌드한 뒤, 서비스만 끝낸 상태에서 실행한다.
#
#   tools/kafka-security.sh        조합을 모두 시험한다
#   tools/kafka-security.sh up     시험용 Kafka만 띄우고, 전체 시나리오를 실행할 환경 변수를 알려 준다
set -euo pipefail
cd "$(dirname "$0")/.." || exit 1
[ -f platform/ojak.js ] || { echo "Restore the commerce workspace with bash examples/commerce/tools/prepare-workspace.sh from the repository root." >&2; exit 1; }
TLS=$PWD/.cache/kafka-security COMPOSE=(docker compose -f docker-compose.kafka-security.yml)
if [ ! -f "$TLS/server.pem" ]; then
  mkdir -p "$TLS"
  openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj "/CN=commerce-msa dev CA" -keyout "$TLS/ca.key" -out "$TLS/ca.pem" 2>/dev/null
  openssl req -newkey rsa:2048 -nodes -subj "/CN=localhost" -keyout "$TLS/server.key" -out "$TLS/server.csr" 2>/dev/null
  openssl x509 -req -in "$TLS/server.csr" -CA "$TLS/ca.pem" -CAkey "$TLS/ca.key" -CAcreateserial -days 365 -extfile <(echo "subjectAltName=DNS:localhost") -out "$TLS/server.crt" 2>/dev/null
  # 컨테이너의 kafka 사용자가 읽는다. 시험용 키다.
  cat "$TLS/server.key" "$TLS/server.crt" "$TLS/ca.pem" > "$TLS/server.pem"; chmod 644 "$TLS/server.pem"
fi
"${COMPOSE[@]}" up -d --wait >/dev/null 2>&1
# 한 번의 요청으로 두 방식의 비밀번호를 함께 바꿀 수 없어 따로 만든다.
"${COMPOSE[@]}" exec -T kafka bash -c 'for user in admin member catalog search cart promotion review point claim settlement notification order payment wms inventory shipping display; do for mechanism in SCRAM-SHA-256 SCRAM-SHA-512; do
  echo "--bootstrap-server kafka:29092 --alter --add-config $mechanism=[password=temp-$user-kafka] --entity-type users --entity-name $user"
done; done | xargs -P 4 -n 9 /opt/kafka/bin/kafka-configs.sh' >/dev/null
if [ "${1:-}" = up ]; then
  echo "KAFKA_BROKERS=localhost:9192 KAFKA_SASL_MECHANISM=scram-sha-512 KAFKA_CA_FILE=$TLS/ca.pem"
  exit
fi
exec node tools/kafka-security.js "$TLS/ca.pem"
