#!/usr/bin/env bash
# Exercise the standalone and JitPack publications without contacting a publishing service.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
unset JITPACK MAVEN_PUBLISH_URL
gradle=(bash examples/commerce/services/spring/gradlew "-Dmaven.repo.local=$work/repository")
runtime=platform/runtime/java
version=$(python3 -c 'import json; print(json.load(open("platform/package.json"))["version"])')
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[a-zA-Z0-9.-]+)?$ ]] || {
  echo "Invalid platform version: $version" >&2
  exit 1
}

"${gradle[@]}" -p "$runtime" -PreleaseVersion="$version" publishToMavenLocal
test -s "$work/repository/commerce/gateway/$version/gateway-$version.jar"
JITPACK=true GROUP=com.github.brody-0125 ARTIFACT=ojak VERSION="v$version" \
  "${gradle[@]}" -p "$runtime" clean build publishToMavenLocal
artifact="$work/repository/com/github/brody-0125/ojak/v$version/ojak-v$version"
test -s "$artifact.pom"
for file in "$artifact.jar" "$artifact-sources.jar"; do
  jar tf "$file" > "$work/entries"
  for notice in LICENSE NOTICE THIRD_PARTY_NOTICES.md; do
    grep -Fxq "META-INF/$notice" "$work/entries"
  done
done

# Resolve solely from the new POM, as a Maven client would, including transitive dependencies.
consumer="$work/consumer"
mkdir -p "$consumer/src/main/java"
echo "rootProject.name = 'ojak-consumer'" > "$consumer/settings.gradle"
cat > "$consumer/build.gradle" <<'GRADLE'
plugins { id 'application' }
repositories {
    exclusiveContent {
        forRepository {
            maven {
                url = uri('../repository')
                metadataSources { mavenPom(); ignoreGradleMetadataRedirection() }
            }
        }
        filter { includeModule('com.github.brody-0125', 'ojak') }
    }
    mavenCentral()
}
dependencies { implementation "com.github.brody-0125:ojak:${ojakVersion}" }
java { toolchain { languageVersion = JavaLanguageVersion.of(21) } }
application { mainClass = 'Smoke' }
GRADLE
cat > "$consumer/src/main/java/Smoke.java" <<'JAVA'
import commerce.gateway.EventRecord;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;

public class Smoke {
    public static void main(String[] args) throws Exception {
        var json = new ObjectMapper();
        var event = EventRecord.of("order", "1", "orders", "key", json.writeValueAsBytes(21), Instant.EPOCH);
        if (!event.topic().equals("orders") || json.readTree(event.value()).intValue() != 21) {
            throw new AssertionError("The consumer could not read the published event");
        }
    }
}
JAVA
"${gradle[@]}" -p "$consumer" -PojakVersion="v$version" run
