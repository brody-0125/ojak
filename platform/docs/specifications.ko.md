# 계약 명세

[사용 설명](../README.ko.md) / [English](specifications.md)

## specs 폴더의 검사

`ojak lint`는 아래의 경우도 막습니다.

| 규칙 | 막는 것 |
| --- | --- |
| `unread-file` | `specs/` 아래에 있지만 `ojak`이 읽지 않는 파일. 계약은 `specs/openapi`, `specs/asyncapi`, `specs/graphql`, `specs/json-schema`에 바로 두거나 `specs/proto/<접두사>/<서비스>/v<버전>/`에 둡니다. Overlay 파일은 OpenAPI 파일 이름을 따릅니다. 확장자가 `.yaml`, `.yml`, `.json`, `.graphql`, `.graphqls`, `.gql`, `.proto`인 파일만 검사하며, 숨김 파일은 검사하지 않습니다. |
| `same-title` | `info.title`과 `info.version`이 다른 서비스의 문서와 같은 OpenAPI 문서. 모의 서버는 이 두 값으로 스펙을 구분합니다. |
| `unknown-service` | 파일 이름의 서비스가 없는 계약, 또는 `x-allowed-callers`나 `x-draft`에 적은 없는 서비스 이름. `policy.yaml`의 `repositories`와 `approval.services`, 그리고 `ojak.yaml`이 있는 프로젝트를 아는 서비스로 봅니다. `repositories`가 비어 있으면 검사하지 않습니다. |
| `schema-mistake` | OpenAPI 문서나 JSON Schema에서 읽을 수는 있지만 작성자가 뜻한 제약이 되지 않는 스키마. 없는 타입, `requried`처럼 잘못 적은 키워드, `properties`에 없는 `required`의 이름, 빈 `enum`, 타입과 다른 `enum` 값, 최댓값보다 큰 최솟값, JavaScript가 읽지 못하는 `pattern`, JSON에 두 번 적은 이름이 해당합니다. `allOf`, `oneOf`, `anyOf`의 각 부분에는 다른 부분의 필드를 `required`로 적을 수 있습니다. |

`openapi-version` 규칙은 `openapi: 3.0.x`로 적은 문서에 3.1의 표기(`type: [string, 'null']`, `const` 등)가 있으면 막습니다. 코드 생성기가 읽지 못하기 때문이며, 고칠 줄과 방법을 알려 줍니다. `ojak`은 OpenAPI 3.0과 3.1을 읽습니다. 같은 `operationId`나 주소를 두 번 적은 문서, `parameters`에 없는 경로 변수, 다른 파일을 가리키는 `$ref`도 `lint`, `check`, `impact`가 고칠 줄과 함께 알리고 멈춥니다.

AsyncAPI는 3.x를 읽습니다. 토픽 하나에는 메시지를 하나만 적고, 메시지의 `name`에는 토픽 이름을 적습니다. JSON 이벤트의 `payload`는 그 토픽의 스키마 파일을 `$ref`로 가리켜야 합니다. 생성 코드는 토픽 이름으로 찾은 스키마를 쓰므로, 문서가 다른 스키마를 가리키면 `lint`가 막습니다.

## 스펙에 적는 확장 필드

OpenAPI 원본에는 표준 문법만 적고, 확장 필드는 같은 폴더의 `<서비스>.overlay.yaml`에 적습니다. 형식은 OpenAPI Overlay 1.0입니다.

```yaml
overlay: 1.0.0
info: { title: catalog 확장 필드, version: 1.0.0 }
extends: ./catalog.yaml
actions:
  - target: $.paths['/products'].post
    update: { x-allowed-callers: [backoffice] }
```

| 확장 필드 | 적는 곳 | 뜻 |
| --- | --- | --- |
| `x-allowed-callers` | API | 호출할 수 있는 서비스. 적지 않으면 모든 서비스가 호출할 수 있음 |
| `x-client-policy` | API | 시간 제한과 재시도의 힌트 |
| `x-draft` | API, 성공 응답의 필드 | 아직 구현하지 않았고, 검토할 사용 서비스 |
| `x-privacy` | 스키마 필드 | 개인정보 등급 |

- `x-privacy`가 필요한 필드나 `x-allowed-callers`가 필요한 API가 있는데 overlay 파일이 아직 없으면, `ojak lint`와 `ojak check`가 파일에 넣을 내용을 출력합니다.
- 모든 명령은 원본과 Overlay를 합친 스펙을 씁니다. 레지스트리에도 합친 스펙을 등록합니다.
- Overlay 표준은 `target`에 맞는 항목이 없어도 성공으로 처리합니다. 그러면 경로 이름을 바꿀 때 호출 제한이 빠질 수 있습니다. 그래서 `ojak`은 맞는 항목이 없으면 파일과 줄 번호를 알려 주고 모든 명령을 실패시킵니다.
- `target`에는 항목 하나를 가리키는 경로만 적습니다. `$.paths.*`처럼 여러 항목을 고르는 식과 `remove`는 받지 않습니다.
- JSON Schema의 `x-privacy`는 스키마 파일에 직접 적습니다. Overlay는 OpenAPI에만 씁니다.

## 코드에서 스펙을 만드는 서비스

스펙을 직접 쓰지 않고 코드에서 생성해도 됩니다. 생성한 파일을 `specs/openapi/<서비스>.yaml`에 두면 `ojak`의 나머지 과정은 같습니다. 확장 필드는 Overlay 파일에 있으므로 스펙을 다시 생성해도 지워지지 않습니다.

| 서비스 | 도구 | 스펙 다시 만들기 |
| --- | --- | --- |
| payment(Spring) | springdoc 2.8 | `services/spring`에서 `gradle :payment:api:test -PwriteSpec` |
| inventory(Rust) | utoipa 6 | `services/inventory`에서 `cargo run -- openapi > ../../specs/openapi/inventory.yaml` |

- 두 서비스의 단위 테스트는 저장소의 스펙이 코드에서 만든 것과 다르면 실패합니다. DB와 Kafka가 없어도 실행됩니다.
- springdoc은 테스트에서만 씁니다. 운영 서버에 스펙을 내보내는 주소는 없습니다.
- 직접 쓴 스펙은 서버의 동작과 다를 수 있습니다. 코드에서 만든 스펙에는 inventory가 빈 `skuIds`를 400으로 거절하는 조건과, payment가 빈 문자열과 음수 금액을 거절하는 조건이 들어갑니다.
- 이런 차이가 요청의 조건을 더 엄격하게 만들면 레지스트리가 호환되지 않는 변경으로 보고 등록을 거절합니다. 서버의 동작은 그대로이므로, `ojak impact`에서 깨지는 서비스가 없는지 확인한 다음 플랫폼 담당자가 `ojak publish --allow-breaking payment-openapi --reason "쓰는 서비스가 없음"`처럼 계약 하나와 이유를 적어 등록합니다. 이 명령은 그 계약의 호환성 규칙을 떼고 등록한 뒤 다시 붙입니다. 이벤트 계약은 "호환성 규칙"의 설명처럼 이전 버전의 상태도 바꿉니다.

### 코드에서 생성하는 계약의 출처 선언

기존 저장소는 별도 선언 없이 계속 `specs/`를 사용해도 됩니다. 빌드에서 생성하는 계약에 내보내기 확인 파일을 요구하려면 저장소 루트에 `ojak-contracts.yaml`을 추가합니다.

```yaml
contracts:
  - artifactId: payment-openapi
    owner: payment
    type: OPENAPI
    path: specs/openapi/payment.yaml
    source: code-first
    exporter: springdoc@2.8
  - artifactId: catalog-openapi
    owner: catalog
    type: OPENAPI
    path: specs/openapi/catalog.yaml
    source: schema-first
```

생성하는 산출물마다 한 번만 선언합니다. 경로, 종류, 소유 서비스, 계약 ID는 기존 계약 이름 규칙과 일치해야 합니다. 지원하는 종류는 `OPENAPI`, `GRAPHQL`, `ASYNCAPI`, `JSON`, `PROTOBUF`입니다. 선언하지 않은 파일은 기존 Schema First 방식으로 처리합니다. 출처 선언 때문에 레지스트리의 계약 ID가 달라지지는 않습니다.

프로젝트의 빌드 도구로 선언한 경로에 스펙을 생성한 뒤 다음 명령을 실행합니다.

```sh
ojak seal-contracts
ojak check
```

`seal-contracts`는 Git 체크아웃 리비전, CI 실행 시 파이프라인 식별자, 선언 파일의 해시와 스테이징된 계약 파일 및 OpenAPI Overlay의 SHA-256 해시를 `.ojak-export.json`에 기록합니다. 스펙 생성 도구를 실행하거나 산출물에 서명하거나 빌드 성공을 증명하지는 않습니다. 선언 파일은 Git에 커밋하고 확인 파일은 커밋하지 않습니다. 리비전이나 파일의 바이트가 바뀌면 Overlay 변경을 포함해 다시 내보내고 확인 파일을 생성합니다. 일반 계약 읽기 과정은 선언된 산출물 누락, 중복 ID, 확인 파일 누락, 해시·체크아웃·파이프라인 불일치를 검출하면 중단하며, 누락된 내보내기를 계약 삭제로 처리하지 않습니다.

Code First CI에서는 깨끗한 체크아웃을 사용하고 생성 대상으로 정해진 파일만 먼저 지운 뒤 빌드합니다. 빌드나 스펙 생성이 실패하면 산출물 생성 작업도 실패해야 합니다. 실패한 상태에서 확인 파일을 만들지 않습니다. 계약을 읽는 모든 작업은 같은 생성 작업의 산출물을 받아야 합니다. 병합 결과 리비전이나 기본 브랜치 리비전이 달라지면 해당 리비전에서도 내보내기와 확인 파일 생성을 성공시켜야 합니다. 이전 MR이나 파이프라인의 확인 파일을 재사용할 수 없습니다. [CI 산출물 전달 예시](ci.ko.md#code-first-산출물-전달)를 참고합니다.

확인 파일 검증이 통과하면 기존 계약 검사, Overlay, 레지스트리 흐름에서 스테이징한 스펙을 사용합니다. 확인 파일은 등록된 계약 버전에 포함되지 않습니다. Code First OpenAPI 계약은 Overlay를 반영한 문서를 YAML 또는 JSON으로 파싱한 값으로 비교합니다. 매핑 키의 순서나 서식만 바뀌면 새 버전을 등록하지 않습니다. 설명, 확장 필드의 값, 배열 순서는 계속 비교합니다. 정수는 정밀도 손실 없이 비교하며, 부동소수점 리터럴이 포함된 문서는 반올림으로 인한 잘못된 동등 판정을 막기 위해 기존 내용 비교 방식을 유지합니다. Code First GraphQL SDL은 소스 위치를 제외한 구문 트리로 비교합니다. 주석, 공백, 쉼표, 블록 문자열의 들여쓰기만 바뀌어 구문 트리가 동일하면 새 버전을 만들지 않습니다. 설명, 타입과 필드 선언, 기본값, 지시어 및 선언 순서는 계속 비교합니다. 배포 기록은 현재 등록된 동일 내용의 버전을 인식하며, 과거 버전은 여전히 원래 내용으로 조회해야 합니다. 소비자 검사도 등록된 잠금 파일이 유효하면 다시 생성하도록 안내하지 않습니다. 이러한 비교는 확인 파일의 바이트 검증을 완화하거나 기존 Schema First 비교 방식을 바꾸지 않습니다. 다른 형식은 기존 비교 규칙을 유지합니다. 프레임워크별 내보내기 도구나 일반적인 의미 동등성 판단은 이 선언에서 제공하지 않습니다.

AsyncAPI는 YAML 또는 JSON으로 파싱한 값에서 저장소 내 상대 참조를 찾아 레지스트리에 등록된 정확한 스키마 버전과 연결합니다. 따옴표로 감싼 참조와 플로 스타일 매핑도 블록 스타일 매핑과 동일하게 처리합니다. 주석, 예제, 리터럴 값 및 확장 필드는 스키마 의존성을 추가하지 않습니다. AsyncAPI 파일의 내용이 그대로여도 참조하는 페이로드 스키마의 등록 버전이 바뀌면 새 AsyncAPI 버전을 등록합니다. 참조 대상이 없으면 등록을 시작하기 전에 오류를 알립니다. 기존 산출물 경로와 토픽 규칙을 유지하며 외부 URI나 외부 스키마의 일부를 가리키는 프래그먼트 참조를 새로 지원하지는 않습니다.
