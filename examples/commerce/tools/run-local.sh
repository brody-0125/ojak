#!/usr/bin/env bash
# 인프라는 docker compose로, 서비스는 이 컴퓨터에서 바로 띄운다. Ctrl+C로 서비스만 끝난다.
set -euo pipefail
cd "$(dirname "$0")/.." || exit 1
[ -f platform/ojak.js ] || { echo "Restore the commerce workspace with bash examples/commerce/tools/prepare-workspace.sh from the repository root." >&2; exit 1; }
# CI의 서비스 계정. 여기 적힌 비밀 값은 이 예시의 Keycloak에만 있다. 개발자는 이 값 대신 ojak login을 쓴다.
export OJAK_CLIENT_ID=${OJAK_CLIENT_ID:-ojak-ci} OJAK_CLIENT_SECRET=${OJAK_CLIENT_SECRET:-ojak-ci-temp-secret}
export KAFKA_PASSWORD=${KAFKA_PASSWORD:-temp-admin-kafka}
LOGS=${LOGS:-/tmp/commerce-msa-logs}; export LOGS; mkdir -p "$LOGS"

docker info >/dev/null 2>&1 || { echo "Docker is not running or cannot be reached. Start Docker and run this again."; exit 1; }
echo "Starting infrastructure (the first run downloads images, which takes a while)"
docker compose -f docker-compose.infra.yml up -d --wait keycloak kafka registry registry-kkachi alloy tempo loki mimir grafana $(docker compose -f docker-compose.infra.yml config --services | grep -E -- '-(db|redis)$') >"$LOGS/infra.log" 2>&1 ||
  { tail -n 30 "$LOGS/infra.log"; echo "Could not start the infrastructure. Full output: $LOGS/infra.log"; exit 1; }

for i in $(seq 60); do
  curl -fs --max-time 2 localhost:8070/-/ready >/dev/null && break
  if [ "$i" = 60 ]; then echo "The registry did not become ready. Check $LOGS/infra.log." >&2; exit 1; fi
  sleep 1
done
# npm copies local file: dependencies. Refresh them when their sources change.
install_packages() {
  local dir=$1 stamp=$1/node_modules/.package-lock.json
  shift
  for source in "$dir/package.json" "$dir/package-lock.json" "$dir/.npmrc" "$@"; do
    if [[ ! -f "$stamp" || "$source" -nt "$stamp" ]]; then
      (cd "$dir" && npm ci --silent --no-fund --no-audit)
      return
    fi
  done
}
install_packages platform
ojak() { node platform/ojak.js "$@"; }
ojak check
published=$(ojak publish); echo "Contracts: $published"
published=$(ojak data-contracts publish); echo "Data contracts: $published"
ojak topics apply --quiet

echo "Building services"
(cd services/spring && ./gradlew -q bootJar) & P1=$!
(for s in shipping point promotion; do (cd "services/$s" && go build -o "bin/$s" "./cmd/$s") || exit 1; done) & P2=$!
wait $P1; wait $P2
(cd services/inventory && cargo build -q)
(cd terminal && cargo build -q)
(cd auth/gateway && go build -o bin/auth-gateway .)
for d in mocks services/display services/storefront-bff; do
  install_packages "$d" platform/runtime/node/package.json platform/runtime/node/*.ts
done

# Stop only the service processes this script started. Never signal the caller's process group.
children=()
stop_services() {
  trap - EXIT INT TERM
  for pid in "${children[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait || true
}
trap stop_services EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# 서비스는 서비스 키와 Kafka 비밀번호가 없으면 시작하지 않는다. 여기서는 개발용 값을 넣는다.
run() { local name=$1 dir=$2; shift 2; (cd "$dir" && SERVICE_KEY="temp-$name-key" KAFKA_PASSWORD="temp-$name-kafka" exec "$@") >"$LOGS/$name.log" 2>&1 & children+=("$!"); }
JVM="-Xmx256m -XX:TieredStopAtLevel=1"
run mocks mocks node --import tsx server.js
run order services/spring java $JVM -jar order/api/build/libs/order.jar
# 하루 한 번 하는 PG 대사를 여기서는 5초마다 실행한다.
run payment services/spring env RECONCILE_CRON='*/5 * * * * *' RECONCILE_GRACE=PT15S java $JVM -jar payment/api/build/libs/payment.jar
run wms services/spring java $JVM -jar wms/api/build/libs/wms.jar
run inventory services/inventory target/debug/inventory-api
run shipping services/shipping bin/shipping
run point services/point bin/point
run promotion services/promotion bin/promotion
run claim services/spring java $JVM -jar claim/api/build/libs/claim.jar
run settlement services/spring java $JVM -jar settlement/api/build/libs/settlement.jar
run display services/display node --import tsx src/api/main.ts
run storefront-bff services/storefront-bff node --import tsx src/main.ts
run auth-gateway auth/gateway bin/auth-gateway

for check in 8000/health 8080/health 8081/health 8082/actuator/health 8083/actuator/health 8084/actuator/health 8085/health 8086/health 8095/health 8097/health 8098/actuator/health 8100/actuator/health; do
  for i in $(seq 60); do curl -fs --max-time 2 "localhost:$check" >/dev/null && break; [ "$i" = 60 ] && { echo "Did not start: $check. Logs: $LOGS"; exit 1; }; sleep 1; done
done
# 이 컴퓨터의 배포를 운영 환경으로 본다. 그래야 ojak impact와 can-i-deploy가 견줄 대상이 생긴다.
ojak record-deploy all --env prod >/dev/null
echo "Ready. Logs: $LOGS"
wait
