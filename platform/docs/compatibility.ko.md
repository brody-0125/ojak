# 레지스트리 및 호환성

[사용 설명](../README.ko.md) / [English](compatibility.md)

## 다른 제품으로 바꾸기

제품의 API 경로, 상태 코드, 오류 본문은 `lib/adapters/`에만 둡니다. 다른 모듈은 아래 표의 경계 모듈이 내놓는 함수를 씁니다. 다른 제품을 쓰려면 같은 이름의 함수를 가진 파일을 만들고 경계 모듈의 가져오기를 바꿉니다. 실행 중에 plugin을 골라 불러오는 기능은 없습니다.

| 하는 일 | 지금 구현 | 경계 모듈 |
|---|---|---|
| 계약과 버전, 호환성 확인, 제안, 배포 기록, 데이터 계약 | `adapters/apicurio.js` | `lib/registry.js` |
| 섶다리(모의 응답 및 계약 테스트) | `adapters/seopdari.js` | `lib/mocks.js` |
| 인증 | `adapters/oidc.js` | `lib/auth.js` |
| MR 승인과 CI 정보 | `adapters/gitlab.js` | `lib/approval.js` |

인증 서버의 주소는 `KEYCLOAK_REALM_URL`의 OIDC discovery로 찾고, 찾지 못하면 Keycloak의 표준 경로를 씁니다. `ojak login`은 찾은 주소를 저장해 두고 토큰 갱신과 logout에 다시 씁니다. `test/architecture.test.js`는 경계 모듈이 아닌 곳에서 adapter를 가져오거나 제품의 API 경로를 적으면 실패합니다.

## Apicurio 버전

Apicurio Registry 서버는 3.4.1을 씁니다. 이 예시의 Java Protobuf 직렬화기(`platform/interop/java`)는 3.4.0입니다.

## 호환성 규칙

| 계약 | 규칙 | 이유 |
| --- | --- | --- |
| JSON Schema | FORWARD_TRANSITIVE | 필드 추가는 통과시키고 필수 필드 삭제는 막기 위해 |
| Protobuf | BACKWARD_TRANSITIVE | 필드 추가는 통과시키고 타입과 번호 변경은 막기 위해 |
| OpenAPI | BACKWARD | 경로나 응답 필드 삭제를 막기 위해 |
| GraphQL | 문법 검사만 | Apicurio가 필드 삭제를 막지 않아 `ojak`이 graphql-js로 따로 비교 |
| AsyncAPI | 참조 검사 | 등록하지 않은 스키마를 참조하는 것을 막기 위해 |

FULL은 안전한 필드 추가까지 막기 때문에 쓰지 않았습니다. 아래는 Apicurio 3.4.0에서 확인한 결과입니다.

| 변경 | BACKWARD | FORWARD | FULL |
| --- | --- | --- | --- |
| JSON 필드 추가 | 차단 | 통과 | 차단 |
| JSON 선택 필드 삭제 | 통과 | 차단 | 차단 |
| JSON 필수 필드 삭제 | 통과 | 차단 | 차단 |
| JSON enum 값 추가 | 통과 | 차단 | 차단 |
| JSON 타입 변경 | 차단 | 차단 | 차단 |
| Protobuf 필드 추가 | 통과 | 차단 | 차단 |
| Protobuf enum 값 추가 | 통과 | 차단 | 차단 |
| Protobuf 필드 삭제 | 차단 | 통과 | 차단 |
| Protobuf 필드 삭제 후 번호를 `reserved`로 지정 | 통과 | 차단 | 차단 |
| Protobuf 타입이나 번호 변경 | 차단 | 차단 | 차단 |

Protobuf에서 `reserved`를 남긴 필드 삭제는 이 규칙으로도 통과합니다. `ojak impact`가 배포된 구독 서비스의 버전과 직접 비교해 찾습니다.

`reserved`에는 지운 필드의 번호만 적습니다. Apicurio 3.4.1은 메시지의 `reserved` 범위를 번호 하나하나로 펼치므로, `reserved 100 to max;` 한 줄이면 메모리를 다 쓰고 멈춥니다. 그래서 파일 하나에서 막은 번호가 10,000개를 넘으면 `ojak`은 레지스트리에 보내지 않고 파일과 줄을 알립니다. enum의 `reserved`와 `extensions`는 세지 않습니다. `ojak`을 거치지 않고 레지스트리에 직접 등록하는 스키마는 막지 못합니다.

계약을 이전 내용으로 되돌려 등록하면 새 버전이 만들어지고, 최신 버전의 내용도 되돌린 내용이 됩니다. 그 사이에 추가한 API나 필드가 없어지는 변경이면 레지스트리가 등록을 거절합니다. 추가한 내용을 쓰는 서비스가 없는지 확인한 뒤 `ojak publish --allow-breaking <계약> --reason <이유>`로 등록합니다. 이유를 적지 않으면 아무것도 등록하지 않습니다. 이유는 등록된 버전에 저장되고, `ojak show <계약> --versions`가 등록한 계정과 함께 보여 줍니다. 계정은 레지스트리가 로그인 정보에서 읽어 기록하므로, CI에서 등록하면 등록용 계정(`service-account-ojak-ci`)으로 표시됩니다.

이벤트의 규칙은 등록된 모든 버전과 비교합니다. 새 버전과 호환되지 않는 이전 버전이 남아 있으면 다음 변경도 모두 거절되므로, `--allow-breaking`은 그 버전의 상태를 `DISABLED`로 바꿔 비교 대상에서 뺍니다. 호환되는 이전 버전은 그대로 둡니다. `ojak`은 `DISABLED` 버전의 본문도 읽으므로, 그 버전으로 배포된 서비스가 있으면 `ojak impact`와 `ojak can-i-deploy`가 계속 비교합니다. 등록한 뒤 명령이 중간에 멈췄으면 같은 명령을 다시 실행합니다.

### ojak이 직접 비교하는 내용

`impact`, `can-i-deploy`, `diff`는 배포된 두 서비스의 스펙을 직접 비교합니다. 호환성을 깨뜨리는 변경은 `BREAKING`으로, 스펙만으로 판단할 수 없는 변경은 `WARNING`으로 표시합니다. `WARNING`만 있으면 배포를 막지 않습니다.

| 대상 | BREAKING | WARNING |
| --- | --- | --- |
| 요청 본문과 파라미터 | 필수 필드, 필수 파라미터, 필수 본문 추가. 타입 변경. 길이, 값, 항목 수, 필드 수의 범위 축소. `pattern`, `multipleOf`, `uniqueItems` 추가. `additionalProperties: false`로 거절되는 필드. 배열과 객체 파라미터의 `style`, `explode` 변경 | `pattern` 변경, `email` 같은 문자열 형식 추가, 이제 받지 않는 필드, 파라미터, 본문 |
| 인증 | 이전 방식이나 scope로는 호출할 수 없게 된 변경 | 여러 방식 가운데 일부만 받지 않게 된 변경 |
| content type | 보내는 형식을 받지 않거나, 읽는 형식으로 응답하지 않음 | |
| 성공 응답 | 쓰는 필수 필드 삭제, 타입 변경, 필수 헤더 삭제, 새 상태 코드 | 선택 필드와 선택 헤더 삭제 |
| 이벤트 | 쓰는 필수 필드 삭제, 타입 변경, null이 올 수 있게 바뀜, JSON enum에 값 추가. Protobuf는 필드 삭제, 필드 번호나 wire 형식 변경(예: 정수를 `double`로, enum을 `string`으로), `bytes`로 변경, enum 값의 번호 변경 | 선택 필드 삭제. Protobuf enum에 값 추가나 같은 번호의 이름 변경 |
| 정수와 실수의 형식 | | `format`이 달라 값이 읽는 쪽의 범위나 정밀도를 넘을 수 있는 변경 |
| GraphQL 쿼리 | 쿼리가 새 스키마에서 유효하지 않음. 고른 필드의 타입 이름, 목록 여부가 바뀌거나 null이 올 수 있게 바뀜. 응답 enum에 값 추가. 변수의 enum 값 삭제, input의 필수 입력 추가와 필수 입력의 타입 변경 | 선택 입력 필드 삭제 또는 타입 변경. 기본값이 있어 필드를 생략할 수 있지만 명시적인 `null`을 더는 받지 않는 경우도 포함합니다. 필드 인자나 변수의 기본값 덕분에 쿼리는 여전히 유효하지만, 변수를 통해 명시적으로 전달한 `null`을 인자가 더는 받지 않는 경우에도 경고합니다. 변수 입력 객체에 `@oneOf` 제약 추가(기존에 필수 필드 하나만 허용한 경우 제외). 종류(`__typename`)에 따라 다르게 처리하는 union이나 interface에 새 타입 추가 |

Protobuf 이벤트를 검사할 때 Ojak은 구독자의 `oneof`에 속한 필드 번호를 비교합니다. 발행자가 그중 두 필드를 함께 보내면 구독자에게는 마지막으로 읽은 값만 남습니다. 두 필드를 모두 읽는 구독자가 있으면 Ojak은 이 변경을 차단합니다. 필드 구성은 그대로 두고 그룹 이름만 바꾸면 차단하지 않습니다.

개별 HTTP 상태 코드의 응답 정의가 `2XX`보다 우선합니다. 예를 들어 소비자가 `200` 응답은 문자열로, 나머지 성공 응답은 정수로 읽는다고 가정합니다. 제공자가 `200` 정의를 삭제하고 `2XX`에 정수 스키마만 남기면 Ojak은 이 소비자와 호환되지 않는다고 판단해 배포를 차단합니다. 나머지 범위는 한 번만 비교합니다. 성공 응답을 `default`로만 적은 API는 `default`를 성공 응답으로 비교합니다.

경로 변수의 이름은 보내는 주소에 나오지 않으므로, 이름만 바꾼 변경은 문제로 보지 않습니다. `discriminator`가 있는 스키마는 스키마를 고르는 값과 각 스키마의 필드도 비교합니다. `allOf`에 공통 필드와 `oneOf`를 함께 적었으면 공통 필드를 종류마다 합쳐 비교합니다. `readOnly` 필드는 요청에서, `writeOnly` 필드는 응답에서 뺍니다.

OpenAPI 3.1 요청 본문과 파라미터에서는 Schema Object의 `$ref`가 가리키는 스키마와 그 옆에 선언된 지원 조건을 함께 비교합니다. 명시적으로 단일 타입을 가진 스키마의 직접 참조에 대해 숫자 범위, 문자열 길이, 배열 크기와 중복 여부, 객체 속성 수, 선언된 필수 속성과 속성 스키마를 비교합니다. 재귀 참조에 붙은 조건은 참조 대상의 최상위 스키마에 전파하지 않습니다. 그 외 인접 조건이나 복합 참조 대상은 덮어쓰지 않고 직접 확인할 경고를 남깁니다. 특히 `unevaluatedProperties`처럼 평가 결과에 의존하는 조건을 독립적인 `allOf` 항목으로 변환하지 않습니다. 일반적인 스키마 포함 관계를 증명하는 검사는 아닙니다. OpenAPI 3.0 참조와 생성된 응답·이벤트 읽기 동작은 그대로 유지합니다.

튜플(`prefixItems`) 요청의 호환성을 검사할 때 이전 스키마의 최대 배열 길이가 JavaScript의 안전한 정수 범위 안에서 0 이상의 값으로 확인되면 그 길이를 넘는 위치는 비교하지 않습니다. 실제로 존재할 수 있는 각 위치는 양쪽 스키마에서 해당하는 `prefixItems` 또는 `items` 조건으로 비교하며, 새 길이 제한은 별도로 비교합니다. 응답과 이벤트는 기존 구조 비교를 유지합니다.

길이 상한이 있는 튜플 요청에서 각 `allOf` 분기가 기본 타입과 선택적인 스칼라 enum으로 구성된 `prefixItems`만 포함한다면, 동일한 분기의 순서 변경을 호환성 위반으로 판단하지 않습니다. 분기 내용이 바뀌면 기존 비교를 수행하고 지원하지 않는 조건은 계속 직접 확인하도록 안내합니다.

`impact`는 판정과 별도로, 바꾼 계약에서 타입이나 형식, null 허용이 달라진 곳을 `Changed types`에 적습니다. 쓰는 서비스가 없는 필드도 적습니다. `--json` 출력에서는 `typeChanges` 필드입니다. `ojak impact --json`은 MCP 도구 `check_impact`와 같은 객체(`env`, `safe`, `contracts`)를 출력합니다.

아래 내용은 호환성을 판정하지 않습니다. 요청 본문과 파라미터에서 `not`, `if`/`then`/`else`, `patternProperties`, `propertyNames`, `dependentRequired`, `dependentSchemas`, `contains`, `minContains`/`maxContains`, `unevaluatedProperties`/`unevaluatedItems` 선언이 바뀌면 해당 스키마 경로에 직접 확인할 경고를 표시합니다. 점이나 탐색 기호를 포함한 속성 이름은 따옴표로 감싸 `body["a.b"]`와 `body.a.b`처럼 구분합니다. 조건의 변경 여부를 탐지할 뿐 검증 조건이 강화됐는지 완화됐는지는 판정하지 않습니다. 변경되지 않은 조건에는 새로운 변경 경고를 표시하지 않으며, 지원하지 않는 참조 인접 조건의 별도 경고는 유지합니다. 응답 및 이벤트 역직렬화 동작은 바뀌지 않습니다.

- 오류 응답(4xx, 5xx)의 본문
- 서버 주소(`servers`), 기본값(`default`), 쿠키 응답, `links`, `callbacks`, `webhooks`
- 응답과 이벤트에서 길이, 범위, `pattern`이 느슨해진 변경. 생성 코드는 이 조건을 검사하지 않습니다.
- 파라미터의 `allowReserved`와 `allowEmptyValue`
- 위에 나열한 JSON Schema 조건의 검증 의미
- OAuth의 토큰 발급 주소와 OpenID Connect 설정 주소

## Apicurio의 Java 직렬화기를 쓸 때

이 예시에서는 Apicurio의 Java 직렬화기를 쓰지 않습니다. 아래는 직렬화기 3.4.0으로 메시지를 보내 확인한 결과입니다.

| 설정 | JSON | Protobuf |
| --- | --- | --- |
| 기본값 | 본문 앞에 5바이트가 붙어 일반 소비자가 읽지 못함 | 같은 이유로 읽지 못함 |
| `apicurio.registry.headers.enabled=true` | 읽음 | 타입 정보가 본문 앞에 남아 읽지 못함 |
| 위 설정에 `apicurio.registry.serde.send-type-ref=false` 추가 | 테스트하지 않음 | 읽음 |

JSON과 Protobuf 모두 본문에 메시지만 담겨야 다른 언어가 읽습니다. 두 번째 줄의 Protobuf는 Java, Go, Rust가 읽지 못했고 Node는 틀린 값을 읽었습니다. 레지스트리를 끄면 스키마를 이미 받은 직렬화기는 계속 동작하지만 새로 만든 직렬화기는 실패합니다.
