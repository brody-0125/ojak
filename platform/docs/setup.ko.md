# 설치 및 설정

[사용 설명](../README.ko.md) / [English](setup.md)

## 개발용 서버 실행

`platform/local/up.sh <specs가 있는 폴더>`는 Keycloak, Kafka, 레지스트리, 모의 서버, 포털을 이 컴퓨터에서 실행하고 그 폴더의 계약을 등록합니다. Docker와 Node.js 22.23.4 이상이 필요합니다. 이미지를 받는 첫 실행은 몇 분 걸리고, 여러 번 실행해도 됩니다. 플랫폼의 새 버전을 받은 뒤 다시 실행하면 바뀐 것만 빌드하고 다시 시작합니다. 끝나면 주소와 개발용 계정을 출력합니다.

- 예시 전체를 실행하는 `examples/commerce/tools/run-local.sh`와 같은 포트를 쓰므로 둘 중 하나만 실행합니다.
- 서버를 멈추려면 `docker compose -f platform/local/compose.yml --profile '*' down`을 실행합니다. `-v`를 붙이면 등록한 계약도 지웁니다.
- 비밀번호는 이 컴퓨터에서만 쓰는 예시 값입니다. 운영 환경에는 이 compose 파일을 쓰지 않습니다.

코드를 생성하려면 Java 11 이상이 필요합니다. Protobuf 이벤트를 쓰는 서비스는 `protoc`도 필요합니다. `ojak status`의 `Generators`가 Java가 있는지 알리고, 도구가 없으면 `ojak add`와 `ojak update`가 설치 방법을 알리고 멈춥니다.

### 이벤트를 받는 코드 테스트하기

`ojak send-event <이벤트>`는 계약의 예시로 이벤트 하나를 만들어 실제 토픽에 보냅니다. 이벤트를 발행하는 서비스를 실행하지 않아도, 받는 코드가 이벤트를 읽는지 확인할 수 있습니다.

```sh
KAFKA_PASSWORD=temp-admin-kafka ojak send-event commerce.order.completed.v1
```

- JSON과 Protobuf 이벤트를 모두 보내고, `ce_id`, `ce_type`, `ce_source`, `ce_time` 헤더를 붙입니다. 토픽이 없으면 만듭니다.
- `--data <파일>`은 파일의 JSON을, `--data -`는 표준 입력의 JSON을 보냅니다. 계약과 맞지 않는 값은 보내지 않습니다.
- `--data`를 생략할 때만 예시를 사용합니다. `null`을 입력하면 계약에 맞는지 검사합니다. JSON 스키마가 허용하면 토픽 이름을 키로 쓰고 `null` 네 바이트를 보냅니다. Kafka 삭제 표식(tombstone)으로 보내지 않습니다.
- Protobuf의 `string` 필드에는 JSON 문자열을 입력합니다. 예를 들어 `order_id`에는 `42`나 `{"value":"0042"}`가 아니라 `"0042"`를 입력합니다. 단일 필드에 `null`을 넣으면 해당 필드를 생략합니다. 배열 원소나 맵의 값에는 `null`을 쓸 수 없습니다.
- Protobuf의 `bytes` 필드에는 숫자 배열이 아니라 표준 또는 URL 안전 방식의 Base64 문자열을 입력합니다. 패딩은 생략해도 됩니다. 예를 들어 `"+/8="`과 `"-_8"`은 모두 `fb ff` 두 바이트를 나타냅니다. 빈 문자열은 길이가 0인 바이트열입니다. 단일 필드에 `null`을 넣으면 해당 필드를 생략합니다. 배열 원소나 맵의 값에는 `null`을 쓸 수 없습니다.
- Protobuf의 `bool` 필드에는 JSON 불리언 `true` 또는 `false`를 입력합니다. 예를 들어 `commerce.wms.outbound-shortage.v1`의 `continues`에는 문자열 `"false"`가 아니라 `false`를 입력합니다. 단일 필드에 `null`을 넣으면 해당 필드를 생략합니다. 배열 원소나 맵의 값에는 `null`을 쓸 수 없습니다.
- Protobuf `float`와 `double`에는 숫자나 `"1.25e2"` 같은 십진수 문자열을 입력합니다. 반올림은 허용하지만, `1e39`처럼 `double`로 표현할 수 있어도 `float`의 범위를 넘는 값은 `float` 필드에 넣을 수 없습니다. 특수값은 `"NaN"`, `"Infinity"`, `"-Infinity"`로만 입력합니다. 단일 필드에 `null`을 넣으면 그 필드를 생략합니다. 배열 원소나 맵 값에는 `null`을 쓸 수 없습니다.
- Protobuf `Timestamp`에는 `2026-01-02T12:04:05.123456789+09:00`처럼 `Z` 또는 UTC 오프셋을 명시한 RFC 3339 문자열을 입력합니다. CLI는 초 단위의 소수점 아래 아홉 자리까지 보존합니다. 단일 필드에 `null`을 넣으면 해당 필드를 생략합니다. 배열 원소나 맵의 값에는 `null`을 쓸 수 없습니다.
- Protobuf 열거형에는 선언된 이름이나 지원하는 정수를 입력합니다. 예를 들어 `status`에는 `"STATUS_PICKNG"`나 `"1"`이 아니라 `"STATUS_PICKING"` 또는 `1`을 입력합니다. 단일 필드에 `null`을 넣으면 해당 필드를 생략합니다. CLI는 Kafka에 연결하기 전에 배열 원소와 맵의 값도 하나씩 확인합니다.
- Protobuf의 32비트 정수 필드에는 해당 타입의 범위 안에서 정수를 입력합니다. 예를 들어 `commerce.wms.stock-adjusted.v1`의 `quantity_delta`에는 `1.0`과 `"1e2"`를 입력할 수 있지만 `1.5`와 `2147483648`은 입력할 수 없습니다. 값이 잘못되면 CLI는 Kafka에 연결하기 전에 필드 경로와 허용 범위를 알려 줍니다.
- Protobuf의 64비트 정수 필드에 큰 값을 입력할 때는 `"9007199254740993"`처럼 따옴표로 감싸세요. CLI는 반올림을 막기 위해 자바스크립트의 안전한 정수 범위(−9007199254740991~9007199254740991)를 벗어나는 숫자를 따옴표 없이 입력하면 거부합니다. 값은 선언한 타입의 범위 안에 있어야 합니다. 예를 들어 `"1e2"`는 100으로 인코딩되지만 `uint64`에는 `"-1"`을 쓸 수 없습니다. 단일 필드에 `null`을 넣으면 해당 필드를 생략합니다. 배열 원소나 맵의 값에는 `null`을 쓸 수 없습니다. 이 정수 필드가 Kafka 키라면 지수 표기 대신 십진수로 적고 앞에 0이나 더하기 기호를 붙이지 마세요. 예를 들어 `"100"`과 `"0100"`은 모두 100으로 인코딩되지만 Kafka 키는 서로 다릅니다.
- Protobuf 맵의 불리언 키에는 `"true"`와 `"false"`를 사용합니다. 정수 키는 선언한 타입의 범위 안에서 십진수로 적고, 음수에만 마이너스 기호를 붙입니다. 앞에 0이나 더하기 기호를 붙이거나 지수로 표기하지 마세요. `"0"`과 `"-0"`을 함께 쓰면 같은 정수를 나타내므로 CLI가 거부합니다. 문자열 키는 `"0042"`처럼 앞에 0이 있어도 그대로 유지합니다.
- `KAFKA_BROKERS`가 `localhost`가 아닌 주소를 가리키면 멈춥니다. 다른 사람이 쓰는 토픽에 예시 이벤트가 섞이지 않게 하기 위해서입니다.
- 받는 서비스에는 Kafka 계정과 토픽을 읽을 권한이 필요합니다. 스펙에 구독을 적은 뒤 그 `specs`가 있는 폴더를 넣어 `platform/local/up.sh`를 다시 실행하면 둘 다 생깁니다. 계정은 서비스 이름, 비밀번호는 `temp-<서비스>-kafka`입니다.
- 처음 보는 서비스가 있으면 `up.sh`가 Kafka를 다시 만들어 토픽에 있던 이벤트가 사라집니다. 토픽과 권한은 다시 적용합니다.

## 서버 주소

ojak을 배포하기 전에 사용할 서버의 주소를 `policy.yaml`의 `addresses`에 적습니다. 이 파일은 패키지에 들어 있으므로 개발자, 코딩 에이전트, 커밋 훅은 환경 변수를 설정하지 않아도 됩니다.

| 항목 | 서버 | 먼저 쓰는 환경 변수 |
| --- | --- | --- |
| `registry` | 레지스트리 앞의 까치 | `REGISTRY_URL` |
| `keycloakRealm` | Keycloak realm | `KEYCLOAK_REALM_URL` |
| `mockServer` | 모의 서버 | `MOCK_SERVER_URL` |
| `portal` | 포털 | `PORTAL_URL` |

`support`에 문의할 곳의 주소나 안내를 적으면, 계정에 권한이 없을 때 `ojak`이 함께 보여 줍니다.

### 설정 값의 확인

`ojak`은 명령을 실행하기 전에 설정을 확인합니다. 틀린 값이 있으면 고칠 곳을 알리고 종료 코드 2로 멈춥니다. 명령의 종료 코드는 성공이면 0, 확인한 결과에 문제가 있으면 1, 실행하지 못했으면 2, 더 새로운 커밋이 있어 건너뛰었으면 75입니다.

- `policy.yaml`: 모르는 이름, 빠진 항목, 형식이 다른 값을 한 번에 모두 알립니다. `http.defaults`가 `http.limits`를 넘거나 `delivery.attempts`의 기본값이 최소와 최대 사이에 없는 경우도 알립니다. `addresses`, `support`, `usage`, `contractTest`, `approval`, `repositories`는 생략할 수 있습니다.
- `ojak.yaml`: `service`의 이름, 경로와 패키지의 형식, `client`, `delivery`, `installed`의 값을 확인합니다. `delivery.attempts`를 바꾸고 `ojak update`를 실행하지 않으면 `ojak check`가 실패합니다. `policy.yaml`의 기본 횟수가 바뀐 것은 새 버전처럼 알리기만 합니다.
- 효과가 없는 설정: TypeScript, Go, Rust의 최상위 `package`, Rust의 `owned`, 이벤트가 없는 서비스의 `eventsOutput`과 `delivery.attempts`처럼 생성 코드를 바꾸지 않는 항목은 `ojak check`가 이유와 함께 알립니다. 종료 코드는 바뀌지 않습니다.
- 환경 변수: 주소가 `http://`나 `https://`로 시작하는지, `OJAK_HTTP_TIMEOUT_MS`가 1 이상의 정수인지, `OJAK_ROOT`의 폴더가 있는지 확인합니다.

### 환경 변수

모두 선택 사항입니다. 서버 주소의 환경 변수는 위의 "서버 주소"에 있습니다.

| 환경 변수 | 용도 | 기본값 |
| --- | --- | --- |
| `OJAK_CLIENT_ID`, `OJAK_CLIENT_SECRET` | CI와 서버에서 로그인할 서비스 계정 | `ojak login`으로 로그인한 계정 |
| `OJAK_NO_BROWSER` | 값이 있으면 로그인할 때 브라우저를 열지 않고 주소만 표시 | 브라우저를 엶 |
| `OJAK_ROOT` | 저장소의 루트 | 현재 폴더에서 위로 올라가며 찾음 |
| `OJAK_HTTP_TIMEOUT_MS` | 서버의 응답을 기다리는 시간(밀리초) | `30000` |
| `OJAK_DEBUG` | 값이 있으면 제품이 보낸 오류 원문을 표시 | 표시하지 않음 |
| `OJAK_BEARER_TOKEN`, `OJAK_SERVICE_KEY` | 계약 테스트에서 보낼 토큰과 서비스 키 | 토큰은 `policy.yaml`의 `contractTest.tokens`로 발급. 서비스 키는 `policy.yaml`의 `contractTest.serviceKey`에 적은 개발용 키 |
| `OJAK_GITLAB_TOKEN` | `ojak approval`이 GitLab API를 호출할 토큰 | 없음 |
| `REGISTRY_GROUP` | 계약을 등록하고 읽는 Apicurio 그룹 | `policy.yaml`의 `registryGroup` |
| `TEMPO_URL` | `ojak usage`가 실제 호출을 읽는 Tempo | `policy.yaml`의 `addresses.tempo` |
| `KAFKA_BROKERS`, `KAFKA_USERNAME`, `KAFKA_PASSWORD` | `ojak topics`, `ojak usage`, `ojak send-event`, `ojak data-contracts check`가 연결할 Kafka와 계정 | `localhost:9092`, `admin`, 비밀번호는 없음 |
| `KAFKA_SASL_MECHANISM`, `KAFKA_SSL`, `KAFKA_CA_FILE` | Kafka의 인증 방식, TLS 사용, 사설 인증서 | `plain`, `KAFKA_CA_FILE`이 있을 때만 TLS 사용, 없음 |
| `PORTAL_REALM_URL`, `PORTAL_MOCK_URL` | 브라우저에서 접속하는 Keycloak과 모의 서버의 주소가 서버에서 쓰는 주소와 다를 때 지정 | 서버 주소와 같음 |
| `XDG_CONFIG_HOME`, `XDG_CACHE_HOME` | 로그인 정보와 캐시를 두는 폴더 | `~/.config`, `~/.cache` |

GitLab이 넣어 주는 `CI`와 `CI_*` 변수도 읽습니다. 직접 정하지 않습니다.

## 프로젝트 설정

프로젝트 폴더에서 `ojak init`을 실행합니다. `ojak`은 `go.mod`나 `package.json` 같은 파일을 보고 언어를 알아낸 뒤 아래 파일을 만듭니다. 이미 있는 파일은 덮어쓰지 않습니다. `.gitlab-ci.yml`이 이미 있으면 파일을 그대로 두고 추가할 내용을 화면에 표시합니다. 추가하는 작업은 `test`와 `build` stage를 사용하므로, 파일에 `stages`가 있으면 빠진 stage도 추가해야 합니다.

| 파일 | 내용 |
| --- | --- |
| `ojak.yaml` | 서비스 이름, 언어, 생성 코드의 위치 |
| `.ojak/ojak.schema.json` | `ojak.yaml`의 JSON Schema. 편집기의 자동 완성과 오류 표시에 사용 |
| `AGENTS.md`, `CLAUDE.md` | 코딩 에이전트가 따를 규칙과 쓸 도구. `AGENTS.md`가 이미 있으면 내용을 두 `ojak` 주석 사이에 넣어 끝에 추가 |
| `.mcp.json`, `.codex/config.toml` | Claude Code와 Codex가 ojak MCP 서버를 실행하는 설정 |
| `.githooks/pre-commit` | 스펙, `ojak.yaml`, GraphQL 쿼리, 생성 코드를 고친 커밋에서 `ojak check`를 실행. 로그인하지 않았으면 알리기만 하고 커밋을 허용하며, CI가 다시 검사 |
| `.gitlab-ci.yml` | MR에서 계약을 검사하고, 병합하면 등록하는 작업. `ci/verify.yml`을 가져옴 |

- 서비스 이름은 Git 원격 `origin`의 저장소 이름입니다. 저장소 안쪽 폴더에서 실행하거나 `origin`이 없으면 폴더 이름을 씁니다. 다른 이름을 쓰려면 `--service`를 붙입니다.
- Kotlin과 Java 프로젝트에 `infrastructure`, `infra`, `adapter-out`, `adapter/out`, `outbound` 같은 모듈이 하나 있으면 그 모듈을 생성 위치로 적습니다. 패키지는 그 모듈의 코드에서 찾습니다. 이런 모듈이 없거나 여럿이면 `Application` 클래스가 있는 모듈을 적고, 여럿일 때는 후보를 알려 줍니다. 브라우저 앱이 아닌 TypeScript 프로젝트에 `src/infrastructure`처럼 같은 이름의 폴더가 있으면 그 아래 `client`를 적습니다. 직접 정하려면 `ojak init --output <폴더나 모듈>`을 실행합니다.
- `ojak init`이 만드는 `ojak.yaml`의 첫 줄은 스키마의 위치입니다. YAML Language Server를 사용하는 편집기(VS Code의 YAML 확장 등)가 이 줄을 읽어 이름을 자동 완성하고 틀린 값을 표시합니다. 이미 있는 `ojak.yaml`에 넣을 줄은 `ojak init --refresh`가 알려 줍니다. 스키마 파일은 `ojak`이 만들므로 직접 고치지 않습니다.
- React 앱에 `@tanstack/react-query`가 있으면 훅까지 만들도록 설정하고, 없으면 fetch 함수만 만들도록 설정합니다.
- Git은 커밋 훅 설정을 저장소에 저장하지 않습니다. 저장소를 새로 받은 개발자는 `git config core.hooksPath .githooks`를 한 번 실행해야 합니다.
- `AGENTS.md`의 규칙이 설치된 ojak보다 오래됐으면 `ojak check`와 `ojak status`가 알려 줍니다. `ojak init --refresh`는 두 `ojak` 주석 사이의 내용만 바꾸고, 직접 고치지 않은 커밋 훅과 스키마도 갱신합니다. 직접 쓴 규칙은 주석 밖에 둡니다.
- `ojak status`는 계정, Keycloak, 레지스트리, 모의 서버, 커밋 훅, MCP 설정, 에이전트 규칙을 확인하고, 문제마다 고치는 방법을 알려 줍니다.
- 배포 작업을 만들려면 `.gitlab-ci.yml`에서 `ci/deploy.yml`을 가져오고 배포 명령을 적습니다. 이 작업은 배포해도 되는지 확인하고, 배포하기 전과 끝난 뒤에 버전을 기록합니다. 배포를 시작한다고 기록한 직후에 한 번 더 확인하므로, 다른 저장소의 배포가 동시에 시작돼 연동이 깨지면 기록을 되돌리고 멈춥니다.
- 환경마다 배포하는 시점이 다르면 `ci/deploy.yml`을 환경 수만큼 가져오고 `rules`에 조건을 적습니다. `rules`를 적지 않으면 기본 브랜치에 병합할 때 실행합니다. 아래 예시는 기본 브랜치인 `develop`에 병합하면 `dev`에, `stage`에서 `v1.2.0-rc.1` 같은 태그를 만들면 `staging`에, `main`에서 `v1.2.0` 같은 태그를 만들면 `prod`에 배포합니다.

  ```yaml
  include:
    - project: <플랫폼 저장소>
      file: /platform/ci/deploy.yml
      inputs: { image: <이미지>, service: order, environment: dev, script: [./deploy.sh dev] }
    - project: <플랫폼 저장소>
      file: /platform/ci/deploy.yml
      inputs:
        image: <이미지>
        service: order
        environment: staging
        rules: [{ if: '$CI_COMMIT_TAG =~ /^v\d+\.\d+\.\d+-rc\.\d+$/' }]
        script: [./deploy.sh staging]
    - project: <플랫폼 저장소>
      file: /platform/ci/deploy.yml
      inputs:
        image: <이미지>
        service: order
        environment: prod
        rules: [{ if: '$CI_COMMIT_TAG =~ /^v\d+\.\d+\.\d+$/' }]
        script: [./deploy.sh prod]
  ```

  계약은 기본 브랜치에서만 등록하므로, 이 구성에서는 저장소의 기본 브랜치를 `develop`으로 둡니다. GitLab에서 태그 이름 `v*`를 보호해야 배포 작업이 `OJAK_PUBLISH_SECRET`을 받습니다. 이 작업은 태그를 어느 브랜치에서 만들었는지 확인하지 않습니다. `main`에서 스펙까지 직접 고친 커밋은 그 계약을 기본 브랜치에서 등록할 때까지 배포할 수 없습니다.
- CI에서 `ojak publish`, `record-deploy`, `retire`는 저장소가 소유한 서비스만 바꿉니다. 저장소와 서비스의 대응은 `policy.yaml`의 `repositories`에 있고, GitLab이 넣어 주는 `CI_PROJECT_PATH`와 비교합니다. 저장소를 새로 만들면 플랫폼 저장소에 한 줄을 추가합니다. `ojak check`와 `ojak can-i-deploy`도 CI에서 같은 확인을 하므로, 한 줄을 빠뜨리면 병합하기 전에 MR에서 실패합니다. 모든 저장소가 `ojak-ci`의 비밀 값을 함께 쓰므로, `.gitlab-ci.yml`을 고쳐 레지스트리를 직접 호출하는 것까지 막지는 못합니다. 그것까지 막으려면 저장소마다 계정을 나눠야 합니다.
- `ojak publish`와 `ojak mock`은 이 커밋보다 새로운 커밋이 기본 브랜치에 있으면 아무것도 바꾸지 않습니다. 이전 파이프라인을 다시 실행했을 때 옛 계약이 최신 버전이 되는 것을 막기 위해서입니다. 최신 커밋은 `git ls-remote`로 확인하므로 CI 이미지에 `git`이 있어야 합니다. 이전 커밋에서도 계약이 이미 등록되어 있으면 배포 작업을 다시 실행할 수 있습니다. 배포를 되돌릴 때 쓰기 때문입니다.
- MR 두 개를 잇달아 병합하면 앞선 커밋의 계약은 등록되지 않습니다. 이때 앞선 커밋의 `ojak can-i-deploy`와 `ojak record-deploy`는 종료 코드 75로 멈추고 배포하지 않습니다. `ci/deploy.yml`은 이 코드를 경고로 처리하므로 파이프라인은 실패하지 않고, 앞선 커밋의 변경은 뒤의 커밋과 함께 배포됩니다.
- 플랫폼 저장소는 `ci/scan.yml`로 Apicurio 이미지의 취약점을 검사합니다. 모의 서버는 기반 이미지의 OS 패키지와 lockfile의 의존성을 검사하고, 직접 만든 인증 프록시 까치는 `govulncheck`로 검사합니다. 이 파일은 GitLab에서 실행해 보지 않았습니다.
- GitLab CI 템플릿은 gitlab-ci-local로만 테스트했고, 실제 GitLab에서는 실행하지 않았습니다. 실제 GitLab에서는 `policy.yaml`의 `ci`에 플랫폼 저장소와 이미지를 적고, 계정 세 개의 비밀 값을 CI 변수로 등록해야 합니다. 변수 이름은 "로그인과 권한"에 있습니다.

## 명령의 출력 언어

명령과 MCP 도구의 메시지, `ojak`이 만드는 파일과 코드 주석은 영어입니다. 스펙에 적은 설명과 이름은 적은 그대로 보여 주므로, 검색어는 스펙에 쓴 언어로 입력합니다. 옵션과 JSON 필드의 이름, 종료 코드, 오류 코드는 [인터페이스 규약](../docs/conventions.ko.md)을 따릅니다.

## 로컬 및 CI 캐시

Ojak은 `${XDG_CACHE_HOME:-~/.cache}/ojak`에 코드 생성기, 파싱한 명세, 게시된 계약 버전과 배포 기록의 사본을 보관합니다. 설치 폴더에 쓰기 권한이 없어도 됩니다. 사본은 현재 사용자만 읽을 수 있습니다.

명령을 실행할 때 레지스트리에서 최신 버전 목록을 조회합니다. 배포 판정에는 최신 배포 기록이 필요합니다. 레지스트리에 연결할 수 없을 때 저장된 계약을 사용하는 조건은 [서비스별 저장소 구성](lifecycle.ko.md#서비스마다-저장소가-다를-때)을 참고하세요.

30일 동안 사용하지 않은 사본은 삭제합니다. CI 작업 간에 캐시를 공유하려면 `XDG_CACHE_HOME: $CI_PROJECT_DIR/.cache`를 설정하고 `.cache/ojak/`을 캐시합니다. 캐시 키에 `$CI_COMMIT_REF_SLUG`를 포함해 브랜치별로 구분합니다.
