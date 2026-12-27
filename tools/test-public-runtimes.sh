#!/usr/bin/env bash
# Run from a full checkout only after both release tags have reached GitHub.
set -euo pipefail
cd "$(dirname "$0")/.."
tag=${1:-}
if [[ $# != 2 || ! ${2:-} =~ ^(go|jvm)$ ]]; then
  echo "Usage: $0 vX.Y.Z go|jvm" >&2
  exit 2
fi
revision=$(bash tools/resolve-release-tag.sh "$tag")
[[ $(git rev-parse --verify "refs/tags/platform/runtime/go/$tag^{commit}") == "$revision" ]] || {
  echo "The root and Go tags must both point to $revision." >&2
  exit 1
}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

if [[ $2 == go ]]; then
  cd "$work"
  export GOENV=off GOTOOLCHAIN=local GOWORK=off GOMODCACHE="$work/modules"
  export GOPROXY=https://proxy.golang.org GOSUMDB=sum.golang.org
  unset GOPRIVATE GONOPROXY GONOSUMDB GOFLAGS
  module=github.com/brody-0125/ojak/platform/runtime/go
  go mod init example.org/ojakcheck
  for attempt in {1..5}; do
    if go get -modcacherw "$module@$tag"; then break; fi
    if (( attempt == 5 )); then exit 1; fi
    sleep 15
  done
  [[ $(go list -m -f '{{.Version}}' "$module") == "$tag" ]]
  go mod verify
  cat > main.go <<'GO'
package main
import gateway "github.com/brody-0125/ojak/platform/runtime/go"
func main() {
    if gateway.URL("ojak-smoke", "fallback") != "https://example.test" {
        panic("unexpected endpoint")
    }
}
GO
  OJAK_SMOKE_URL=https://example.test go run -mod=readonly .
  go test -count=1 -mod=readonly "$module"
  exit 0
fi

# The first artifact request can start a JitPack build. Bound the entire retry loop.
base="https://jitpack.io/com/github/brody-0125/ojak/$tag"
timeout -k 5s 300s curl -fsSL --proto '=https' --connect-timeout 10 --max-time 55 \
  --retry 16 --retry-all-errors --retry-delay 15 -o "$work/ojak.pom" "$base/ojak-$tag.pom" || {
  echo "JitPack did not return the POM. Check $base/build.log" >&2
  exit 1
}
mkdir -p "$work/src/main/java"
echo "rootProject.name = 'ojak-consumer'" > "$work/settings.gradle"
cat > "$work/build.gradle" <<'GRADLE'
plugins { id 'application' }
repositories {
    exclusiveContent {
        forRepository { maven { url = uri('https://jitpack.io') } }
        filter { includeModule('com.github.brody-0125', 'ojak') }
    }
    mavenCentral()
}
dependencies { implementation "com.github.brody-0125:ojak:${ojakVersion}" }
application { mainClass = 'Smoke' }
GRADLE
cat > "$work/src/main/java/Smoke.java" <<'JAVA'
import commerce.gateway.EventRecord;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
public class Smoke {
    public static void main(String[] args) throws Exception {
        var json = new ObjectMapper();
        var event = EventRecord.of("order", "1", "orders", "key", json.writeValueAsBytes(21), Instant.EPOCH);
        if (json.readTree(event.value()).intValue() != 21) throw new AssertionError("Invalid event");
    }
}
JAVA
bash examples/commerce/services/spring/gradlew --no-daemon --refresh-dependencies -p "$work" -PojakVersion="$tag" run
