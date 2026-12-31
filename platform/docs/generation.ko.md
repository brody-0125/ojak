# 코드 생성

[사용 설명](../README.ko.md) / [English](generation.md)

## 연동 코드 생성

프로젝트마다 `ojak.yaml`에 쓰는 API와 필드를 적습니다. 구독하는 이벤트의 목록은 AsyncAPI에서 읽고, `events`에는 그 이벤트에서 쓰는 필드만 적습니다.

```yaml
service: display
language: typescript
output: src/infrastructure/client
uses:
  catalog:
    apis:
      getProduct: [productId, name, description, imageUrl, "skus[].skuId", "skus[].price"]
  promotion:
    apis:
      quote: [discount]
events:
  commerce.catalog.product-changed.v1: [productId]
```

`uses`는 호출하는 서비스마다 필요한 내용을 한곳에 모읍니다. 항목은 `apis`, `graphql`(query 파일), `headers`와, 생성 위치를 정하는 `output`, `package`, `owned`입니다. API에는 필드 목록, `all`, 또는 `fields`, `timeoutMs`, `attemptMs`, `attempts`를 가진 map을 적습니다. `configuration: none`을 적으면 `ojak`이 연결 설정 파일을 만들지 않고 `ojak add`가 추가할 코드를 보여 줍니다.

### 생성 위치

`output`은 API 클라이언트의 기본 위치입니다. 서비스가 out 모듈을 여러 개로 나누면, 호출하는 서비스마다 `uses` 아래에 위치를 따로 적습니다. 경로는 `ojak.yaml`이 있는 폴더를 기준으로 하고 저장소 안만 가리킬 수 있습니다.

```yaml
service: order
language: kotlin
output: infrastructure/src/main/kotlin
package: commerce.order.infrastructure.client
eventsOutput: out-kafka/src/main
eventsPackage: commerce.order.infrastructure.kafka
uses:
  member:
    apis:
      getAddress: [recipient, phone]
  payment:
    output: out-payment/src/main/kotlin
    package: commerce.order.infrastructure.pg
    apis:
      createPayment: [paymentId]
```

| 항목 | 정하는 것 | 적지 않으면 |
| --- | --- | --- |
| `output`, `package` | 모든 API 클라이언트의 소스 폴더와 패키지. `package`는 Kotlin과 Java만 씁니다 | 필수. API를 호출하지 않는 Kotlin과 Java 서비스는 생략할 수 있습니다 |
| `uses.<서비스>.output`, `uses.<서비스>.package` | 그 서비스의 API 클라이언트. Rust의 `package`는 crate 이름입니다 | 최상위 `output`, `package`. Rust의 crate는 `<서비스>_client` |
| `eventsOutput` | 이벤트 코드. Kotlin과 Java는 `kotlin`(또는 `java`), `proto`, `resources`를 담는 폴더를 적습니다 | Kotlin과 Java는 `output`이 있는 모듈의 `src/main`, TypeScript는 `<output>/events/generated`, Go와 Rust는 `<output>/events` |
| `eventsPackage` | 이벤트 코드의 패키지. Rust에서는 crate 이름이고, Go와 TypeScript에서는 쓰지 않습니다 | `commerce.<서비스>.events`, Rust는 `events` |
| `owned`, `uses.<서비스>.owned` | 주소와 인증을 정하는 연결 설정 파일. Rust는 이 파일을 만들지 않습니다 | 아래 설명 |

- 지정한 폴더 아래의 구조는 언제나 같습니다. 위 예시의 결제 클라이언트는 `out-payment/src/main/kotlin/commerce/order/infrastructure/pg/payment/generated`에, 이벤트 타입은 `out-kafka/src/main/kotlin/commerce/order/infrastructure/kafka/generated`에 생깁니다.
- `uses`에 `output`을 적은 서비스는 연결 설정도 그 위치에 따로 만듭니다. Kotlin에서는 `PaymentClientConfiguration.kt`입니다. 최상위 `owned`를 적으면 모든 서비스를 그 파일 하나에 모으고, `uses.<서비스>.owned`는 그 서비스에만 적용합니다. 브라우저 앱은 `http.ts` 하나를 함께 쓰므로 최상위 `owned`만 씁니다.
- 위치를 바꾸고 다시 생성하지 않으면 `ojak check`가 실패합니다. `ojak update`는 이전 위치의 생성 파일을 지우고 새 위치에 만듭니다. 프로젝트가 소유하는 연결 설정 파일은 지우거나 고치지 않습니다. 새 연결 설정 파일을 만들었고 최상위 설정이 정하는 연결 파일에 같은 서비스가 남아 있으면, 그 파일에서 지울 서비스를 알려 줍니다.
- Gradle 모듈과 모듈 사이의 의존성은 프로젝트가 추가합니다. 결제 모듈에는 공통 패키지와 `spring-boot-starter-web`이 필요합니다.
- 한 서비스가 발행하는 이벤트와 구독하는 이벤트는 같은 위치에 만듭니다.

### 모노레포와 멀티 모듈

모노레포에서는 서비스나 앱마다 자기 폴더에 `ojak.yaml`을 둡니다. `ojak`은 저장소 전체에서 이 파일을 깊이에 상관없이 찾습니다. `node_modules`, `vendor`, `build`, `target`, `dist`, 점으로 시작하는 폴더, 안에 든 다른 Git 저장소는 찾지 않습니다. 같은 `service` 이름을 두 파일에 적으면 오류입니다. `ojak init`은 서비스마다 그 폴더에서 실행합니다. npm, pnpm, yarn의 workspaces로 여러 프로젝트를 묶은 폴더에서 `ojak init`을 실행하면 묶은 프로젝트를 알려 주고 멈춥니다. 폴더 전체가 서비스 하나라면 `--service`로 이름을 줍니다. 서비스의 안쪽 폴더에서 실행한 명령은 그 서비스에 적용됩니다.

- JVM 앱의 경우 현재 폴더에서 여러 애플리케이션 모듈을 발견하면 `ojak init`은 대상을 임의로 선택하지 않습니다. 앱의 폴더에서 실행하거나, 폴더 전체를 하나의 서비스로 설정하려면 `--output`과 `--package`를 명시합니다. 선택한 앱에 기존 소스가 있다면 해당 패키지를 사용하지만, 소스가 없는 별도 모듈의 패키지는 다른 앱을 임의로 골라 추론하지 않습니다. 이 경우 패키지를 직접 지정합니다. 이 기능은 일반적인 `src/main/java`와 `src/main/kotlin` 경로를 사용하며 사용자 정의 소스 세트와 composite build 메타데이터는 자동으로 추론하지 않습니다. 이런 배치에서는 명세에서 정확한 소스 경로를 지정합니다. init을 다시 실행하더라도 기존 명세를 유지합니다.
- 두 프로젝트의 생성 위치나 연결 설정 파일이 겹치면 `ojak add`와 `ojak update`는 파일을 바꾸기 전에 멈추고, `ojak check`는 실패합니다. 여러 앱이 클라이언트 하나를 함께 쓰려면 그 패키지에 `ojak.yaml`을 따로 둡니다. 브라우저 앱의 `http.ts`는 여러 앱이 함께 쓸 수 있습니다.
- 생성할 위치에 `ojak.lock.json`에 없는 파일이 있고 생성 표시도 없으면, 직접 쓴 파일로 보고 덮어쓰지 않고 멈춥니다.
- Go의 import 경로는 생성 폴더에서 가장 가까운 `go.mod`로 정합니다. 연결 파일이 다른 모듈의 코드를 쓰는데 `go.mod`나 `go.work`에 그 모듈이 없으면, 실행할 `go mod edit` 명령을 알려 줍니다.
- 서비스 이름에는 `-`를 쓸 수 있습니다. Kotlin, Java, Go의 패키지 이름에서는 `-`를 빼고(`gift-card`는 `giftcard`), Protobuf 패키지와 `specs/proto` 아래의 폴더에는 `_`로 적습니다(`gift_card`). 언어의 키워드와 같은 이름에는 뒤에 `_`를 붙입니다(`return_`).
- 한 Cargo workspace에서는 crate 이름이 겹칠 수 없습니다. 두 서비스가 같은 API를 쓰면 `uses.<서비스>.package`로, 둘 다 이벤트를 쓰면 `eventsPackage`로 crate 이름을 바꿉니다. 겹치면 `ojak`이 알려 줍니다.
- `uses`에 `output`을 적은 서비스의 모듈에 공통 패키지가 없으면 그 모듈의 빌드 파일에 추가할 내용을 알려 줍니다. Rust는 서비스의 `Cargo.toml`에 있는지만 확인합니다.
- 브라우저 앱의 코드를 앱 밖의 패키지에 만들 때는 최상위 `owned`도 그 패키지 안으로 정합니다. 그대로 두면 패키지의 코드가 앱의 `http.ts`를 import합니다.

#### 명시적 워크스페이스 구성

저장소 루트에 `ojak.workspace.yaml`을 선택적으로 두고 앱과 관련 빌드 디렉터리를 저장소 배치와 분리해 정의할 수 있습니다. 앱 ID는 기존에 발견된 `ojak.yaml`의 `service`와 일치해야 합니다.

```yaml
apps:
  checkout:
    manifest: apps/shop/ojak.yaml
  billing:
    manifest: backend/billing/api/ojak.yaml
    modules:
      - backend/billing/domain
    deploymentUnit: billing-api
libraries:
  shared-client: shared/client
buildOnly:
  conventions: build-logic
```

모든 경로는 저장소 내부의 실제 위치를 가리키는 상대 경로입니다. 워크스페이스를 명시할 경우 발견된 모든 로컬 서비스 명세를 한 번씩 나열해야 합니다. 서비스 명세가 없는 라이브러리나 빌드 전용 폴더는 별도 서비스를 만들지 않으며, 같은 디렉터리를 여러 항목에 지정할 수 없습니다. 명세 파일을 이동하더라도 앱 ID는 그대로 유지할 수 있습니다.

Ojak은 파일을 생성하기 전에 로컬 카탈로그를 읽는 과정에서 이 구성을 검증합니다. 계약 소유권, 출력 경로, 잠금 파일 및 실제 배포 기록은 변경하지 않습니다. 배포 단위는 메타데이터이며 기본값은 앱 ID입니다. 이 파일이 없는 저장소는 기존과 동일하게 동작합니다. `ojak update`와 `ojak check`는 선언된 앱 또는 모듈의 하위 디렉터리에서 실행하면 해당 앱을 선택합니다. 저장소 루트에서는 모든 앱을 대상으로 실행합니다. 여러 앱의 경로와 겹치는 디렉터리에서는 앱 ID 또는 `all`을 지정합니다. 공유 라이브러리, 빌드 전용 또는 앱에 할당되지 않은 디렉터리에서는 `check`로 전체 앱을 검사하며, `update`는 다른 앱의 잠금 파일까지 바꾸지 않도록 앱 ID 또는 `all`을 명시해야 합니다. 명시한 앱 ID가 항상 우선합니다. 다른 CLI 명령과 MCP 도구는 기존 서비스 선택 방식을 사용합니다(예: `add_api`에는 앱의 서비스 ID를 지정합니다). 빌드 도구별 탐색, 공유 클라이언트 소유권 및 앱별 배포는 별도 작업입니다.

서비스 이름이 `all`이면 해당 서비스의 `ojak.yaml`이 있는 폴더나 그 앱만 사용하는 모듈에서 서비스 이름을 생략하고 `ojak update --local` 또는 `ojak check`를 실행하세요. 해당 서비스만 선택됩니다. `ojak check all`처럼 `all`을 인자로 지정하면 모든 로컬 서비스를 선택합니다.

### 확장 헤더

```yaml
uses:
  payment:
    apis:
      createPayment: [paymentId]
    headers:
      X-Caller-Token:                      # salt로 서명한 토큰
        sign: { account: order, saltEnv: PAYMENT_CALLER_SALT, expiresInSeconds: 300, message: "{account}:{expiresAt}", token: "{account}.{expiresAt}.{signature}" }
      X-Client-Channel: { value: batch }
```

| 방식 | 값의 출처 |
| --- | --- |
| `env` | 환경 변수. 서비스를 시작할 때 읽습니다 |
| `file` | 파일. 요청마다 다시 읽습니다 |
| `value` | `ojak.yaml`에 적은 글자. 스펙의 `securitySchemes`가 자격 증명으로 받는 헤더에는 쓸 수 없습니다. `http`, `oauth2`, `openIdConnect`의 `Authorization`도 해당합니다 |
| `sign` | 계정과 salt로 만든 토큰. salt는 `saltEnv`나 `saltFile`로만 받고 `ojak.yaml`에 적지 않습니다 |
| `provider` | 서비스가 `HeaderProviders.register`(Java, Kotlin), `RegisterHeaderProvider`(Go), `registerHeaderProvider`(Node), `register_header_provider`(Rust)로 등록한 함수. 메서드와 경로를 받습니다 |

- `sign`에는 `algorithm`(기본 `hmac-sha256`, `hmac-sha512`, `hmac-sha1`, `sha256`, `sha512`, `jwt-hs256`, `jwt-hs512`), `saltEncoding`(`text`, `hex`, `base64`), `encoding`(`hex`, `base64`, `base64url`), `expiresInSeconds`, `timeUnit`, `message`, `token`과 JWT의 `claims`를 적습니다. 기본값은 가정이므로 제공 서비스가 검증하는 방식에 맞춥니다. `sha256`과 `sha512`는 키 없이 서명하므로 `message`에 `{salt}`를 넣어야 하고(예: `"{salt}{account}"`) `saltEncoding`은 `text`만 씁니다. `token`에 `{account}`, `{issuedAt}`, `{expiresAt}`을 넣으면 `message`에도 넣어야 합니다. salt가 올바른 `hex`나 `base64`가 아니면 서비스가 시작하지 않습니다. 호출하는 서비스의 API가 인자로 받는 헤더 이름은 쓸 수 없습니다.
- 시각이 든 토큰은 요청을 보낼 때마다, 다시 보낼 때도 새로 만듭니다.
- 환경 변수, 파일, 함수가 없으면 서비스를 시작하지 않습니다. 헤더는 설정한 서비스에만 보내고 다른 origin으로 가는 redirect에는 싣지 않으며, `X-Service-Key`, `traceparent`, `Host`, `Content-Length`, `Content-Type`은 바꿀 수 없습니다. 브라우저 앱은 `headers`를 쓸 수 없습니다.

| 파일이나 폴더 | 내용 | 고치는 주체 |
| --- | --- | --- |
| `generated/`(Java 이벤트는 `eventsOutput`이 정하는 폴더, Rust는 `generated/`) | API 클라이언트, 이벤트 타입, 토픽 이름, 소비자 그룹, 재시도, 실패 토픽, 압축 | `ojak`만 |
| `ojak.lock.json` | 쓴 계약의 버전, 생성 파일의 해시, 코드를 만든 `ojak`의 버전 | `ojak`만 |
| `ClientConfiguration.kt`(또는 `.java`), `clients.ts`, `clients.go` | 주소와 인증. `ojak`이 처음 한 번만 만들고 덮어쓰지 않음 | 프로젝트 |
| `platform/runtime` | 연결, 시간 제한과 재시도, 오류 분류, 추적, Kafka 재시도 | 플랫폼 담당자 |

- `ojak`은 선택한 API와 그 API의 타입만 만듭니다. 선택하지 않은 API가 바뀌어도 생성 코드는 바뀌지 않습니다.
- 승인받지 않은 API를 선택하면 `ojak add`는 코드를 만들지 않고, `x-allowed-callers`를 고쳐 MR을 올릴 Overlay 파일을 알려 줍니다.
- `ojak`이 쓴 파일은 모두 커밋합니다. `.gitignore`의 `out/`이나 `generated/` 같은 규칙 때문에 그 파일이 커밋에서 빠지면 `ojak update`는 해당 규칙과 줄 번호를 알리고, `ojak check`는 실패합니다.
- 저장소를 함께 쓰는 사람은 같은 버전의 `ojak`을 씁니다. 더 새로운 `ojak`이 만든 코드를 이전 버전으로 다시 만들면 `ojak update`가 알립니다. 이때는 바뀐 파일을 Git으로 되돌리고 `ojak`을 새 버전으로 올린 뒤 다시 실행합니다. 코드를 만든 버전은 `ojak status`로 확인합니다.
- `clients.ts`와 `clients.go`는 환경 변수 `<서비스>_URL`(예: `INVENTORY_URL`)이 있으면 그 주소를 쓰고, 서비스 키를 `SERVICE_KEY`에서 읽습니다. `SERVICE_KEY`가 없으면 서비스가 시작하지 않습니다. 모의 서버는 키를 확인하지 않으므로, 모의 서버만 호출할 때는 아무 값이나 넣습니다. `ojak mock --list`가 모의 서버의 주소와 함께 두 변수를 출력합니다. Kotlin과 Java에서는 `ojak add`가 알려 주는 설정을 `application.yml`에 넣습니다. Rust에서는 `ojak add`가 보여 주는 연결 코드가 두 변수를 읽습니다.
- 두 브랜치에서 각각 API를 추가하면 `ojak.yaml`, `ojak.lock.json`, 주소와 인증 파일이 충돌합니다. `ojak.yaml`과 주소와 인증 파일은 양쪽 내용을 남겨 직접 합칩니다. lockfile은 `git checkout --ours <파일>`로 한쪽을 고르고 `ojak update`를 실행하면 `ojak.yaml`에 맞게 다시 만들어집니다.
- `ojak add`, `ojak fields`와 MCP의 `add_api`는 코드를 만들지 못하면 `ojak.yaml`을 실행하기 전 내용으로 되돌립니다.
- `ojak add`나 MCP `add_api`에 적은 필드 목록은 그 API에 이미 선언한 목록을 대체합니다. 둘 다 선언에서 빠진 필드를 알려 줍니다.
- `ojak.yaml`에서 서비스를 빼면 `ojak update`는 그 서비스의 생성 파일을 지우고 지운 수를 출력합니다. 프로젝트가 소유한 연결 설정 파일이 그 서비스를 아직 연결하면 `ojak update`가 파일 이름을 알려 줍니다. 그 파일에서는 직접 서비스를 빼야 합니다.
- `ojak check`는 생성 파일을 손으로 고쳤거나, `ojak.yaml`을 바꾸고 코드를 다시 만들지 않았으면 실패합니다. 스펙에 새 버전이 있거나 코드를 만든 `ojak`의 버전이 지금 버전과 다르면 실패하지 않고 알려 주기만 합니다. 설치한 버전은 `ojak --version`으로 확인합니다.
- Java와 Kotlin, TypeScript, Go의 공통 코드는 호출 오류를 거절(rejected), 응답 없음(unavailable), 스펙과 다른 응답(protocol)으로 나눕니다. Rust 단말은 같은 분류를 `terminal/src/wms.rs`에 직접 구현했습니다.
- API 클라이언트와 이벤트 타입을 Kotlin, Java, TypeScript, Go, Rust로 만듭니다. Kotlin과 Java는 공통 코드를 같이 쓰며, Kafka 연결과 재시도도 공통 코드에 있습니다.
- 생성한 TypeScript 코드는 Node.js 22.18 이상에서 `node src/main.ts`처럼 바로 실행할 수 있고, `tsconfig.json`에 `erasableSyntaxOnly`를 켜도 컴파일됩니다.
- 응답 스키마에서 배열 또는 map의 값이 해당 컬렉션을 다시 참조하면 기본 TypeScript 생성기는 재귀 타입을 그대로 생성하지 못합니다. Ojak은 코드 생성 전에 계약과 연산, 응답, 참조를 알려 줍니다. 일반 필드를 통해 자신을 참조하는 이름 있는 객체는 이 검사로 막지 않습니다. Orval fetch 클라이언트가 프로젝트에 적합하면 `ojak.yaml`에 `client: fetch`를 설정하세요. 자기 자신 또는 서로를 참조하는 배열과 map의 예제로 타입 컴파일을 검증했습니다. 생성된 TypeScript 타입은 런타임 JSON Schema 검증을 대신하지 않습니다.
- Kotlin과 Java의 생성 코드와 공통 패키지는 Spring Boot 3과 4에서 동작합니다. Spring Boot 4에서는 API를 호출하려면 `spring-boot-starter-restclient`를, 이벤트를 쓰려면 `spring-boot-starter-kafka`를 더합니다. 빠진 것은 `ojak update`가 알려 줍니다. 다른 서비스의 응답과 이벤트는 Jackson 2로 읽고, 서비스의 컨트롤러는 Spring Boot 4의 Jackson 3을 그대로 씁니다. 추적 정보를 보내려면 서비스에 3은 `spring-boot-starter-actuator`, 4는 `spring-boot-starter-opentelemetry`가 있어야 합니다. 그 밖의 주 버전이면 `ojak init`과 `ojak update`가 알립니다.
- `tsconfig.json`의 엄격한 옵션, Kotlin의 `allWarningsAsErrors`, `cargo clippy --workspace -- -D warnings`처럼 경고를 오류로 다루는 빌드도 생성 코드 때문에 실패하지 않습니다. 프로젝트의 코드에서 deprecated API를 호출하면 경고는 그대로 나옵니다.
- Spring의 Kafka 구독은 `@Payload` 타입으로 받는 방식을 고릅니다. `ByteArray`(`byte[]`)는 원문을 받고, 생성된 이벤트 타입은 변환한 객체를 받습니다. 읽지 못한 이벤트는 AsyncAPI에 적은 횟수만큼 시도한 뒤 받은 바이트 그대로 실패 토픽에 보냅니다.
- 필수 필드가 없거나 null을 허용하지 않는 필수 필드가 null인 응답과 이벤트는 읽지 않고 오류로 알립니다. 안쪽 객체의 필드도 같습니다. Go에서는 필수인 배열이나 map의 null을 nil로 읽습니다.
- Java와 Kotlin에서 응답과 이벤트를 읽을 때 숫자나 boolean이 없거나 null이면 0이나 false로 읽지 않고 실패합니다. 정수 필드에 소수가 와도 소수점 아래를 버리지 않고 실패합니다. 모르는 enum 값은 생성 타입의 `unknown_default_open_api`로 읽습니다. 공통 코드가 서비스의 `ObjectMapper`를 복사해 이 설정을 켭니다.
- Kotlin 문자열은 `$name`과 `${...}`를 실행합니다. default, enum, const에 이런 값이 있는 스펙으로는 `ojak`이 Kotlin 코드를 만들지 않습니다.
- 프로젝트가 새 이벤트를 구독하면 `ojak update`와 `ojak add`가 그 이벤트를 받는 코드의 예시를 프로젝트의 언어로 출력합니다. 처음으로 이벤트를 받는 프로젝트에는 연결을 포함한 전체 예시를, 이미 이벤트를 받는 프로젝트에는 추가할 처리 코드만 보여 줍니다. `ojak`은 이 코드를 프로젝트의 파일에 넣지 않습니다. 프로젝트가 새로 발행하는 이벤트에는 필요한 헤더를 붙여 보내는 코드의 예시를 출력합니다.
- 공통 코드의 패키지 이름과 버전은 `policy.yaml`의 `runtime`에서 정합니다. 먼저 [공통 패키지를 배포](runtime.ko.md#공통-패키지-배포)합니다. 프로젝트에 이 패키지가 없으면 `ojak add`와 `ojak update`가 추가할 설정을 표시합니다.
- 언어별 생성 규칙은 `lib/languages/`에 언어마다 파일 하나로 둡니다. 새 언어를 추가하려면 파일을 하나 만들고 `index.js`에 적습니다. `ojak.yaml`에 지원하지 않는 언어를 적으면 `ojak`이 쓸 수 있는 언어를 알리고 멈춥니다.
- Go의 `clients.go`는 생성 폴더 옆 `clients/`에 만듭니다. 다른 곳에 두려면 `ojak.yaml`의 `owned`에 경로를 적습니다.
- Node에서 Protobuf 이벤트를 쓰면 프로젝트의 `package.json`에 `@bufbuild/protobuf`를 추가해야 합니다. `platform/`에서 `npm install`도 먼저 실행해야 합니다.
- Node의 `consume`은 구독하는 토픽의 처리 함수를 하나라도 빠뜨리면 타입 검사에서 실패합니다.
