#!/usr/bin/env bash
# Ojak이 쓰는 서버를 이 컴퓨터에 모두 띄우고, 한 폴더의 계약을 등록한다. 여러 번 실행해도 된다.
# 사용법: platform/local/up.sh <specs가 있는 폴더>. 끝낼 때: docker compose -f platform/local/compose.yml --profile '*' down (-v를 붙이면 등록한 계약도 지운다)
set -euo pipefail
PLATFORM=$(cd "$(dirname "$0")/.." && pwd)
export COMPOSE_FILE=$PLATFORM/local/compose.yml
[ -d "${1:-}/specs" ] || { echo "Usage: platform/local/up.sh <folder that has specs, such as .>"; exit 1; }
cd "$1"
docker info >/dev/null 2>&1 || { echo "Docker is not running or cannot be reached. Start Docker and run this again."; exit 1; }
node -e 'const [a,b,c]=process.versions.node.split(".").map(Number); process.exit(a>22 || a===22 && (b>23 || b===23 && c>=4) ? 0 : 1)' || { echo "Install Node.js 22.23.4 or later."; exit 1; }
# 설치와 빌드에 시간을 쓰기 전에, 다른 프로그램이 쓰는 포트를 모두 알린다. 이미 띄운 이 환경의 서버가 쓰는 포트는 뺀다.
ours=$(docker compose --profile '*' ps --format '{{.Ports}}')
busy=
for port in 8180 9092 8070 3100 5511 8586 9091; do
  [[ $ours == *":$port->"* ]] || ! (: < "/dev/tcp/127.0.0.1/$port") 2>/dev/null || busy="$busy
  $port  $(docker ps --filter "publish=$port" --format 'container {{.Names}}' | grep . || echo "find it with: lsof -i :$port")"
done
[ -z "$busy" ] || { echo "Other programs use the ports that this environment needs. Stop them and run this again.$busy"; exit 1; }
# 아래 값은 local/compose.yml의 서버에만 있는 예시용 계정이다. 이 스크립트는 다른 주소의 서버에 쓰지 않는다.
export OJAK_CLIENT_ID=ojak-ci OJAK_CLIENT_SECRET=ojak-ci-temp-secret KAFKA_PASSWORD=temp-admin-kafka
export REGISTRY_URL=http://localhost:8070 KEYCLOAK_REALM_URL=http://localhost:8180/realms/platform MOCK_SERVER_URL=http://localhost:8586 KAFKA_BROKERS=localhost:9092
ojak() { node "$PLATFORM/ojak.js" "$@"; }

echo "1/4 Installing packages and building the portal"
# 새 버전을 받은 뒤에 다시 실행하면 바뀐 것만 다시 설치하고 빌드한다.
install() { [ "$1/node_modules/.package-lock.json" -nt "$1/package-lock.json" ] || npm --prefix "$1" ci --silent --no-fund --no-audit; }
install "$PLATFORM"
install "$PLATFORM/portal"
if [ ! -d "$PLATFORM/portal/dist" ] || [ -n "$(find "$PLATFORM/portal/src" "$PLATFORM/portal/public" "$PLATFORM/portal/package-lock.json" "$PLATFORM/portal/astro.config.mjs" "$PLATFORM/lib" -newer "$PLATFORM/portal/dist" -print -quit)" ]; then
  npm --prefix "$PLATFORM/portal" run --silent build
fi
# 이미 실행 중인 서버는 시작할 때 읽은 코드를 쓴다. 코드가 바뀌었을 때만 뒤에서 다시 시작한다.
STARTED=$PLATFORM/portal/dist/.started CHANGED=
if [ -n "$(docker compose --profile portal ps -q kkamagwi)" ] && { [ ! -f "$STARTED" ] || [ -n "$(find "$PLATFORM" -name node_modules -prune -o -newer "$STARTED" -type f -print -quit)" ]; }; then CHANGED=1; fi
# 이벤트를 주고받는 서비스마다 Kafka 계정이 필요하다. Kafka는 계정을 시작할 때만 읽으므로, 계정을 더하면 Kafka를 다시 만들고 아래에서 토픽과 권한을 다시 적용한다.
# 다른 저장소에서 실행했을 때 더한 계정은 남긴다. compose는 이 폴더의 .env를 언제나 읽는다.
ACCOUNTS=$PLATFORM/local/.env
for file in specs/asyncapi/*.yaml; do
  service=$(basename "$file" .yaml)
  [[ $service =~ ^[A-Za-z0-9][A-Za-z0-9.-]*$ ]] && ! grep -qsF "user_$service=" "$COMPOSE_FILE" "$ACCOUNTS" || continue
  touch "$ACCOUNTS"
  known=$(sed -n "s/^KAFKA_ACCOUNTS='\(.*\)'$/\1 /p" "$ACCOUNTS")
  echo "KAFKA_ACCOUNTS='${known}user_$service=\"temp-$service-kafka\"'" > "$ACCOUNTS"
done
echo "2/4 Starting Keycloak, Kafka and the registry (the first run downloads images, which takes a few minutes)"
docker compose --progress quiet up -d --wait keycloak kafka registry registry-kkachi
for i in $(seq 60); do curl -fs "$REGISTRY_URL/-/ready" >/dev/null && break; [ "$i" = 60 ] && { echo "The registry did not start. See: docker compose -f $COMPOSE_FILE logs registry"; exit 1; }; sleep 1; done
echo "3/4 Registering the contracts in $PWD and starting the mock server"
ojak publish
ojak topics apply --quiet
# 주소 목록은 길어서 여기서는 보이지 않는다. ojak mock --list가 다시 보여 준다.
mock=$("$PLATFORM/local/mock.sh" . 2>&1) || { echo "$mock"; exit 1; }
echo "4/4 Starting the portal"
docker compose --progress quiet --profile portal up -d kkamagwi-kkachi
[ -z "$CHANGED" ] || docker compose --progress quiet --profile portal --profile mock restart kkamagwi seopdari
touch "$STARTED"
for i in $(seq 60); do curl -fs http://localhost:3100/-/ready >/dev/null && curl -fs "$MOCK_SERVER_URL/-/ready" >/dev/null && break; [ "$i" = 60 ] && { echo "The portal or the mock server did not start. See: docker compose -f $COMPOSE_FILE --profile '*' logs kkamagwi seopdari"; exit 1; }; sleep 1; done
cat <<END

Ready. The accounts below exist only in this local Keycloak.
  Portal       http://localhost:3100   (user dev, password temp)
  Mock server  http://localhost:8586   (addresses for each service: ojak mock --list)
  Keycloak     http://localhost:8180   (user admin, password temp)
  Kafka        localhost:9092          (user <service>, password temp-<service>-kafka)
Next: run ojak login (user dev, password temp), then ojak status.
END
