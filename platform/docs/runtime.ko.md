# 런타임 패키지 및 실패 처리

[사용 설명](../README.ko.md) / [English](runtime.md)

## 공통 패키지 배포

생성된 코드는 `platform/runtime`의 공통 패키지를 씁니다. 플랫폼 저장소와 다른 저장소에 있는 서비스는 이 패키지를 비공개 저장소에서 받으므로, 서비스를 연결하기 전에 플랫폼 담당자가 한 번 배포합니다.

1. `policy.yaml`의 `runtime`에서 패키지 이름을 조직에 맞게 바꿉니다. Go 모듈 이름은 플랫폼 저장소의 주소에 `/platform/runtime/go`를 붙인 값입니다. `runtime/go/go.mod`의 이름도 같게 고칩니다.
2. 플랫폼 저장소의 `.gitlab-ci.yml`에 `platform/ci/runtime.yml`을 include로 추가합니다.
3. `policy.yaml`의 버전과 같은 태그를 push합니다. 예: `platform/runtime/go/v1.0.0`

| 언어 | 받는 곳 | 서비스에서 준비할 것 |
| --- | --- | --- |
| TypeScript | GitLab 패키지 저장소(npm) | `.npmrc`에 scope의 registry 주소와 토큰 |
| Kotlin, Java | GitLab 패키지 저장소(Maven) | `build.gradle.kts`의 `repositories`에 저장소 주소와 토큰. Maven은 `pom.xml`의 `repositories`에 저장소 주소, `settings.xml`에 토큰 |
| Go | 플랫폼 저장소의 태그 | `GOPRIVATE`에 GitLab 주소, Git 인증 |
| Rust | 플랫폼 저장소의 태그. Cargo registry를 쓰면 `runtime.rust`에 `git` 대신 `registry`를 적습니다 | Git 인증 |

- 이 이름의 패키지를 공개 registry에서 받지 않도록 저장소 주소를 꼭 지정합니다. 같은 이름의 패키지를 다른 사람이 공개 registry에 올릴 수 있습니다.
- 태그의 버전이 `policy.yaml`과 다르거나 이미 배포한 버전이면 CI 작업이 실패합니다. 버전을 올릴 때는 `policy.yaml`과 각 언어의 패키지 파일을 함께 고칩니다.
- CI 없이 배포하려면 `node platform/runtime/pack.mjs`가 만든 파일을 `npm publish`로 올리고, `platform/runtime/java`에서 `MAVEN_PUBLISH_URL`을 지정해 `gradle publish`를 실행합니다.

코드 생성기 jar는 처음 쓸 때 Maven Central에서 내려받습니다. `ojak`은 내려받은 파일과 캐시에 있는 파일의 SHA-256을 실행할 때마다 확인하고, `lib/generation/codegen.js`에 적은 값과 다르면 파일을 지우고 멈춥니다. 생성기 버전을 올릴 때는 이 값도 함께 바꿉니다.

## 쓰는 필드 적기

`ojak.yaml`에 적은 필드만 생성 코드의 타입에 들어갑니다. 적지 않은 필드를 읽는 코드는 컴파일되지 않으므로, 선언과 실제 사용이 달라지지 않습니다. 제공 서비스가 필드를 지울 때 `ojak impact`는 그 필드를 쓰는 서비스만 깨진다고 알려 줍니다.

- 하위 필드는 `skus[].price`처럼 적습니다. YAML의 `[]` 목록 안에서는 `"skus[].price"`처럼 따옴표로 감쌉니다.
- 모든 필드를 쓰면 `all`이라고 적습니다. 응답을 그대로 전달하는 storefront-bff의 API가 그렇습니다.
- 일부 필드를 빼는 문법은 없습니다. `ojak fields catalog-api getProduct --except description`을 실행하면 나머지 필드를 목록으로 풀어서 적습니다.
- 필드를 적지 않으면 모든 필드를 쓰는 것으로 봅니다. 이때 `ojak check`는 실패하지 않고 알려 주기만 합니다.
- `all`로 적었거나 필드를 적지 않은 서비스가 깨진다고 나오면, 보고서에 실제로 쓰는지 확인하라는 문장을 함께 표시합니다.
- 필드를 고른 응답의 타입 이름은 API 이름으로 짓습니다. `getProduct`의 응답은 `GetProductResult`, 그 안의 `Sku`는 `GetProductSku`입니다. `all`이면 스펙의 이름을 그대로 씁니다.
- 요청 본문과 오류 응답은 줄이지 않습니다. 객체를 `allOf`로 합친 응답은 필드를 고를 수 있습니다. `anyOf: [객체, null]`처럼 null일 수 있는 객체의 필드도 고를 수 있습니다. `oneOf`나 `anyOf`로 스키마를 둘 이상 합쳤거나 `allOf`의 부분들이 같은 필드를 다르게 정의한 응답은 필드를 고를 수 없으므로 `all`로 적습니다.
- `oneOf`나 `anyOf`로 적은 응답은 언어마다 읽을 수 있는 타입으로 만듭니다. `discriminator`가 있으면 Kotlin과 Java에서는 부모 타입 하나와 스키마마다 하위 타입을 만듭니다. 없으면 모든 스키마의 필드를 가진 클래스 하나를 만들고, 모든 스키마에서 필수인 필드만 필수로 둡니다. `mapping`을 적지 않으면 스키마가 그 필드에 허용하는 값이 하나일 때 그 값을 쓰고, 아니면 스키마의 이름을 씁니다. `oneOf`나 `anyOf`와 나란히, 또는 `allOf`로 함께 적은 공통 필드는 모든 언어의 타입에 들어갑니다. 스키마마다 `required`만 다르게 적은 `oneOf`와 `anyOf`는 객체 하나로 읽습니다.
- `discriminator`가 있는 객체에서 필드를 고르면 고른 필드만 가진 타입을 만들고 하위 타입은 만들지 않습니다.
- Kotlin과 Java에서 null을 보낼지는 서비스의 Jackson 설정이 아니라 스펙이 정합니다. 값을 넣지 않은 선택 필드는 보내지 않고, null을 허용하는 필수 필드는 null로 보냅니다.
- `type: string`에 `format: decimal`을 적은 필드는 모든 언어에서 문자열입니다. `"10.50"`은 적힌 그대로 전달됩니다.
- 객체인 쿼리 파라미터는 필드마다 인자 하나가 되고, 실제로 보내는 이름을 따릅니다. `style: deepObject`이면 `filter[owner]`, 기본 형식이면 필드 이름으로 보냅니다. 코드에서는 `filterOwner`로 부릅니다. 아무 키나 받는 객체는 map으로 남습니다. `content: application/json`으로 적은 파라미터는 JSON 문자열을 받습니다.
- 폼의 배열은 값마다 한 번씩 보내고, `multipart/form-data`의 객체는 JSON 파트로 보냅니다. Kotlin과 Java에서는 파일 응답을 임시 파일로 저장합니다. 다 쓴 뒤에는 지웁니다.
- TypeScript에서 배열이나 헤더에 든 날짜는 `2026-01-02` 같은 문자열입니다.
- 정한 필드와 `additionalProperties`를 함께 적은 객체에서 Kotlin과 Rust의 생성 타입은 정한 필드만 가집니다. TypeScript, Go, Java의 생성 타입은 나머지 필드도 가집니다.
- 한 객체의 두 필드가 생성 코드에서 같은 이름이 되면(예: `type`과 `@type`) 뒤의 필드에 번호를 붙입니다(`type2`). JSON의 이름은 바뀌지 않습니다.
- 언어에서 쓸 수 없는 이름은 생성 코드에서만 바꿉니다. 예를 들어 Java에서는 `true`가 `_true`가 됩니다. 한글 필드의 이름은 그대로 쓰고, Go에서는 다른 패키지에서도 읽을 수 있게 앞에 `X`를 붙입니다(`X상태`). 한글 필드에 바로 적은 객체와 enum에는 `OrderValue`처럼 따로 타입 이름을 붙입니다. 파라미터도 같습니다. `filter[created-at]`은 `filterCreatedAt`으로 부르고, 한글 파라미터에는 Go에서 앞에 `x`를 붙입니다.
- 같은 스키마를 쓰는 두 자리에서 서로 다른 필드를 고르면(예: `from.name`과 `to.zip`) 자리마다 타입을 만들고 두 번째 타입에 번호를 붙입니다(`GetParcelPerson2`).

## 시간 제한과 재시도

서비스 사이의 REST 호출에 시간 제한과 재시도를 공통으로 적용합니다. `ojak`이 API마다 값을 정해 코드로 만들고, 언어별 공통 코드가 그 값을 지킵니다. 값은 아래 순서로 덮어씁니다. `x-client-policy`는 Overlay 파일에 적습니다.

| 순서 | 정하는 곳 | 예시 |
| --- | --- | --- |
| 1. 공통값 | `policy.yaml`의 `http.defaults` | 전체 3초, 한 번에 1초, 최대 2회 |
| 2. 제공 서비스의 힌트 | OpenAPI의 `x-client-policy` | 결제 승인은 PG를 기다리므로 10초 |
| 3. 사용 서비스의 예외 | `ojak.yaml`의 API에 적은 `timeoutMs`, `attemptMs`, `attempts` | 무선망을 쓰는 단말의 스캔은 최대 3회 |

```yaml
uses:
  wms:
    apis:
      recordScan: { fields: [remainingQuantity], attempts: 3 }
```

- 다시 보내도 결과가 같은 요청만 재시도합니다. GET, HEAD, PUT, DELETE와 연산 수준의 파라미터 재정의를 적용한 뒤 `Idempotency-Key` 헤더가 필수인 요청이 해당합니다. 헤더 이름은 대소문자를 구별하지 않습니다. 선언이 모호하거나 같은 이름의 쿼리 파라미터만 있으면 재시도 가능하다고 판단하지 않습니다. 조회용 POST는 제공 서비스가 `x-client-policy: { idempotent: true }`를 적습니다. 나머지는 한 번만 보냅니다.
- `x-client-policy.idempotent`에는 따옴표 없이 불리언 값을 적습니다. `false`로 설정하면 GET 요청도 재시도하지 않습니다. 이 항목을 생략하면 HTTP 메서드와 헤더에 따라 재시도 여부를 정합니다. `"false"` 같은 문자열이나 숫자, 배열, 객체, `null`을 지정하면 클라이언트 생성을 중단합니다.
- 연결 실패, 시간 초과, 429, 502, 503, 504에서만 재시도합니다. 대기 시간은 조금씩 다르게 정하고, `Retry-After`에 초가 적혀 있으면 그만큼 기다립니다. 기다리면 전체 제한을 넘을 때는 바로 실패합니다.
- 예외가 `http.limits`의 상한(10초, 3회)을 넘으면 코드를 만들지 않습니다.
- 공통값이 바뀌면 `ojak check`는 실패하지 않고 알려 줍니다. `ojak update`를 실행해야 새 값이 적용됩니다.
- 브라우저에서 부르는 API는 대상이 아닙니다. 프론트 앱의 시간 제한은 `http.ts`에서 정합니다.
- `policy.yaml`의 공통값은 예시입니다. 운영하는 API의 응답 시간을 보고 정합니다.

Java, Go, Rust, Node의 공통 코드를 일시 오류, 연결 끊김, 늦은 본문, 시간 초과 등 같은 상황 10개로 테스트했고 결과가 같았습니다.

## 호출이 실패했을 때

생성한 클라이언트를 공통 코드의 함수로 감싸 부르면 언어마다 다른 오류가 하나의 형식으로 바뀝니다.

| 언어 | 부르는 방법 | 오류 |
| --- | --- | --- |
| TypeScript | `remote('order', orders.getOrder({ orderId }))` | `RemoteError` |
| Go | `gateway.Call("order", orders.GetOrder(ctx, id).Execute)`, 응답 본문이 없으면 `gateway.Run` | `*gateway.RemoteError` |
| Kotlin(Java도 같은 메서드) | `RemoteException.call("order") { orders.getOrder(id) }`, 응답 본문이 없으면 `RemoteException.run` | `RemoteException` |

| 종류 | 뜻 | 할 일 |
| --- | --- | --- |
| `rejected` | 429가 아닌 4xx. 다시 보내도 결과가 같음 | `code`를 보고 업무 오류로 바꿈 |
| `unavailable` | 연결 실패, 시간 초과, 429, 5xx | 멱등 요청이면 나중에 다시 보냄 |
| `protocol` | 응답이 스펙과 달라 읽을 수 없음 | 제공 서비스가 배포한 버전을 확인 |

- 응답을 받지 못했으면 `status`는 0입니다. TypeScript, Kotlin, Java는 성공 응답을 읽지 못했을 때도 0입니다.
- 응답에 필수 필드가 없거나, 스펙이 null을 허용하지 않는 필수 필드가 null일 때도 종류는 `protocol`입니다.
- 원인은 로그에서 찾습니다. TypeScript는 공통 코드의 `log`에 오류를 `error`로 넘기면 부른 주소, 상태 코드와 원인이 남습니다. Go는 `Error()`에 부른 주소와 원인이 들어 있고, Kotlin과 Java에서는 예외의 원인(`cause`)에 있습니다. 연결하지 못했으면 주소와 이유가, 응답을 받았으면 상태 코드와 본문이 들어 있습니다. 로그에 적는 주소에서 쿼리는 뺍니다.
- Go의 `Error()`에는 내부 주소가 있으므로 고객에게 보이지 않습니다. 고객에게 보일 문구에는 `Detail`을 씁니다. TypeScript의 `message`에는 주소가 없습니다.

## 이벤트 처리가 실패했을 때

이벤트를 받는 공통 코드는 AsyncAPI에 적은 횟수만큼 처리를 시도합니다. 모두 실패하면 받은 이벤트를 헤더와 함께 실패 토픽으로 보내고 다음 이벤트로 넘어갑니다.

| 로그 | 수준 | 뜻 |
| --- | --- | --- |
| `Event handling failed` | 경고 | 시도 한 번이 실패함. 몇 번째 시도인지와 원인이 함께 남음 |
| `Event moved to the dead letter topic` | 오류 | 모든 시도가 실패해 실패 토픽으로 보냄. 서비스는 이 이벤트를 다시 처리하지 않음 |

- 두 로그에는 `event_id`가 있습니다. 이 값으로 같은 이벤트의 로그를 모으고, 실패 토픽에서 `ce_id` 헤더가 같은 메시지를 찾습니다.
- Kotlin과 Java에서 `ClassCastException`처럼 다시 해도 같은 결과인 오류는 다시 시도하지 않고 바로 실패 토픽으로 보냅니다.
- 알림은 두 번째 로그에 겁니다. 첫 번째 로그만 있으면 다음 시도에서 처리됐을 수 있습니다.
- 실패 토픽은 메시지를 3일 동안 보관하므로 그 안에 원인을 확인합니다. `ojak`에는 실패 토픽의 메시지를 다시 보내는 명령이 없습니다.
