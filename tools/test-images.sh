#!/usr/bin/env bash
# Build and smoke-test the Linux images. If given an output file, save the tested images for promotion.
set -euo pipefail
cd "$(dirname "$0")/.."
out=${1:-}
component_to_save=${2:-all}
case "$component_to_save" in
  all|kkachi|kkamagwi|seopdari) ;;
  *) echo 'Select all, kkachi, kkamagwi or seopdari.' >&2; exit 1 ;;
esac
[[ -z "$out" || ! -e "$out" ]] || { echo "Refusing to overwrite $out" >&2; exit 1; }
tmp=$(mktemp -d)
id="ojak-images-$(basename "$tmp" | tr '[:upper:].' '[:lower:]-')"
net=
containers=()
images=()
archive=()
cleanup() {
  local status=$?
  trap - EXIT INT TERM
  set +e
  for container in "${containers[@]}"; do
    if (( status )); then docker logs --tail 30 "$container" >&2; fi
    docker rm -fv "$container" >/dev/null
  done
  if [[ -n "$net" ]]; then docker network rm "$net" >/dev/null; fi
  for image in "${images[@]}"; do docker image rm "$image" >/dev/null; done
  rm -rf "$tmp"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

revision=${IMAGE_REVISION:-local}
version=${IMAGE_VERSION:-local}
mkdir "$tmp/notices"
cp LICENSE NOTICE THIRD_PARTY_NOTICES.md "$tmp/notices/"
build() {
  local component=$1 file=$2 context=$3 ref="$id/$1:tested"
  # A named BuildKit context keeps the same Dockerfiles usable from standalone component directories.
  { cat "$file"; printf '\nCOPY --from=notices / /usr/share/doc/ojak/\n'; } |
    docker buildx build --load --build-context "notices=$tmp/notices" -f - -t "$ref" \
      --label org.opencontainers.image.source=https://github.com/brody-0125/ojak \
      --label org.opencontainers.image.licenses=Apache-2.0 \
      --label "org.opencontainers.image.title=ojak-$component" \
      --label "org.opencontainers.image.revision=$revision" \
      --label "org.opencontainers.image.version=$version" "$context"
  images+=("$ref")
  if [[ "$component_to_save" == all || "$component_to_save" == "$component" ]]; then
    archive+=("$ref")
  fi
  case "$(docker image inspect -f '{{.Config.User}}' "$ref")" in
    nonroot|nonroot:*|65532|65532:*) ;;
    *) echo "$component must run as the distroless nonroot user." >&2; exit 1 ;;
  esac
}
build kkachi platform/kkachi/Dockerfile platform/kkachi
build kkamagwi platform/portal/Dockerfile platform
build seopdari platform/seopdari/Dockerfile platform/seopdari

net=$(docker network create --internal "$id")
start() {
  local container
  container=$(docker create --network "$net" "$@")
  containers+=("$container")
  docker start "$container" >/dev/null
}
start --network-alias db -e POSTGRES_PASSWORD=local-test-only postgres:17-alpine
start --network-alias proxy -v "$PWD/platform/auth/registry.yaml:/etc/kkachi/config.yaml:ro" "${images[0]}"
start --network-alias seopdari -e DATABASE_URL=postgres://postgres:local-test-only@db/postgres "${images[2]}"
start "${images[1]}"
portal=${containers[3]}
# The portal listens on loopback and returns 503 until the contract registry is available.
docker exec "$portal" /nodejs/bin/node --input-type=module -e '
import { setTimeout as sleep } from "node:timers/promises";
for (const [url, status, expected] of [
  ["http://127.0.0.1:3100/healthz", 503, "reading the registry"],
  ["http://proxy:9080/-/live", 200],
  ["http://seopdari:8586/-/ready", 200],
]) {
  for (let i = 0; ; i++) {
    const response = await fetch(url, { signal: AbortSignal.timeout(2000) }).catch(() => null);
    if (response?.status === status && (!expected || (await response.text()) === expected)) break;
    if (i === 44) throw Error("Unexpected response from " + url + ": " + response?.status);
    await sleep(1000);
  }
  console.log(url, status);
}'
for i in 0 1 2; do
  container=${containers[$((i + 1))]}
  for file in LICENSE NOTICE THIRD_PARTY_NOTICES.md; do
    docker cp "$container:/usr/share/doc/ojak/$file" "$tmp/$file"
    cmp "$tmp/$file" "$file"
  done
done
if [[ -n "$out" ]]; then
  docker save -o "$out" "${archive[@]}"
fi
