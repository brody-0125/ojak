# 섶다리 인수 기준 및 검증 방법

섶다리가 아래 조건을 만족하는지 확인합니다. REST, GraphQL, gRPC, Kafka 이벤트의 조건은 처음 만들 때 Microcks 1.16.0의 실제 동작을 기준으로 정했습니다. Microcks의 테스트 코드에서 확인할 항목을 고르고, 같은 요청을 실행 중인 Microcks에 보내 기대값을 정했습니다. Microcks는 그 뒤 제거했으므로 지금 테스트는 섶다리에만 실행합니다.

## 판정

- `acceptance/run.mjs`가 아래 조건을 실행 중인 서버에 확인합니다. 조건이 모두 통과해야 인수합니다.
- R과 C 조건의 기대값은 Microcks에서 기록해 `acceptance/golden/`에 저장한 값입니다. 다만 `over int32` 사례는 Microcks와 다르게 실패를 기대합니다. 섶다리는 `format: int32`의 범위를 검사합니다.

## 참고한 Microcks 테스트

| Microcks 테스트 | 가져온 항목 |
|---|---|
| `RestControllerIT` | 예시 응답, 필수 인자, 없는 서비스 |
| `TestControllerIT` | 계약 테스트의 통과와 실패 |
| `GraphQLControllerIT` | 필드 선택, 별칭, fragment, 변수, introspection |
| `GrpcServerCallHandlerIT` | unary 호출, 입력 값으로 예시 선택, 오류 |
| `ProducerManagerTest`, `KafkaProducerManagerTest` | 토픽 이름, 예시 발행, header |

## REST

| ID | 조건 |
|---|---|
| R-1 ~ R-17 | `compare/mock.mjs`의 요청 17개에 기록한 상태 코드, CORS 헤더, 성공 본문으로 답한다 |
| C-1 ~ C-31 | `compare/contract.mjs`의 계약 테스트 31개에서 통과 여부와 서비스에 보낸 요청이 기록과 같다 |

오류 응답의 content type과 실패 설명의 문구는 비교하지 않습니다.

## GraphQL

요청 주소는 `/graphql/<제목>/<버전>`입니다.

| ID | 조건 |
|---|---|
| G-1 | 요청한 필드만 반환한다 |
| G-2 | 객체나 enum 인자가 있는 필드는 첫 예시로 답한다 |
| G-3, G-4 | 인자가 모두 scalar이면 직접 적은 값이나 변수의 값으로 예시를 고른다 |
| G-5 | 별칭을 적용하고 여러 필드를 한 응답에 모은다 |
| G-6 | 맞는 예시가 없으면 400 |
| G-7 | 없는 operation은 404 |
| G-8 | 문법 오류는 400 |
| G-9 | `operationName`으로 operation을 고른다 |
| G-10, G-13 | `__typename`과 `__schema`에 답한다 |
| G-11 | 없는 서비스나 버전은 404 |
| G-12 | GET 요청도 받는다 |
| G-14 | fragment 안의 inline fragment 필드도 반환한다 |

## gRPC

| ID | 조건 |
|---|---|
| P-1 | unary 호출에 예시로 답한다 |
| P-2 | 입력 필드가 모두 scalar이면 값으로 예시를 고른다 |
| P-3 | 맞는 예시가 없으면 첫 예시로 답한다 |
| P-4 | 이름에 `_`가 있는 필드로도 예시를 고른다 |
| P-5 | streaming 호출은 `NOT_FOUND` |
| P-6 | reflection(`grpc.reflection.v1`)으로 서비스 목록을 알려 준다 |

## Kafka 이벤트

| ID | 조건 |
|---|---|
| E-1 | 토픽 `<공백과 -를 뺀 제목>-<버전>-<operation>`에 발행한다 |
| E-2 | 메시지 예시마다 payload를 JSON으로 발행한다 |
| E-3 | 예시의 header를 붙인다 |
| E-4 | key는 발행 시각(밀리초)이다 |
| E-5 | 약 3초 간격으로 다시 발행한다 |
| E-6 | 서비스 계정은 자기가 구독하는 이벤트의 모의 토픽에서 메시지를 받는다 |
| E-7 | 서비스 계정은 구독하지 않는 모의 토픽을 읽지 못한다 |
| E-8 | 서비스 계정은 모의 토픽에 쓰지 못한다 |
| E-9 | 모의 토픽이 지워지면 다시 만들어 발행한다 |
| E-10 | 예시의 `{{ uuid() }}`, `{{ randomInt(1, 5) }}`, `{{ now(yyyy) }}`를 보낼 때마다 새 값으로 바꾼다 |
| E-11 | operation에 `x-mock-frequency`(초)가 있으면 그 간격으로 발행한다 |

## 이벤트 계약 테스트

`POST /api/tests`에 `runnerType: ASYNC_API_SCHEMA`와 `testEndpoint: kafka://<브로커>/<토픽>`을 보냅니다. 서버는 `timeout`(최대 10초) 동안 토픽에 새로 들어온 메시지를 읽어 AsyncAPI의 payload 스키마(JSON)와 비교합니다.

| ID | 조건 |
|---|---|
| T-1 | 스키마에 맞는 메시지는 통과한다 |
| T-2 | 맞지 않는 메시지는 실패하고, 결과에 메시지의 값을 남기지 않는다 |
| T-3 | 메시지가 들어오지 않으면 실패한다 |
| T-4 | 스펙에 없는 토픽과 서버가 쓰지 않는 브로커는 400 |
| T-5 | `ojak mock`이 등록한 스펙으로 테스트해, 모의 메시지는 통과하고 `{}`는 실패한다 |

섶다리는 모의 토픽을 만들고 메시지를 10분만 남깁니다. `examples/commerce/tools/run-mock.sh`는 서비스 계정에 구독하는 이벤트의 모의 토픽을 읽는 권한(Read, Describe)만 줍니다. E-6부터 E-8까지는 `cart` 계정으로 확인합니다. 확인할 때는 `cart` 서비스가 실행 중이 아니어야 합니다. 같은 소비자 그룹에 실행 중인 서비스가 있으면 E-6이 메시지를 받지 못합니다.

## 권한, 입력 검사, 자원 제한

| ID | 조건 |
|---|---|
| S-1 | 토큰 없는 등록은 401 |
| S-2, S-3, S-4 | 2xx 응답이 없는 스펙, `:`가 있는 버전, 붙어 있는 경로 인자는 400 |
| S-5 | `//` 경로에 500을 반환하지 않는다 |
| S-6, S-7 | 비밀번호나 query가 있는 테스트 주소와 형식이 틀린 `operationsHeaders`는 400 |
| S-8 | 오래 걸리는 `pattern`이 있어도 서버가 답하고 그 테스트는 실패한다 |
| S-9 | 제안 계정은 gRPC, GraphQL, 이벤트 산출물을 올릴 수 없다 |
| S-10 | 자신을 참조하는 스펙과 NUL 문자가 있는 스펙은 400 |
| S-11, S-12 | 동시에 실행하는 계약 테스트는 4개, API마다 남기는 테스트 기록은 100개까지다 |
| S-13 | 깊게 중첩한 introspection은 400이고 서버는 계속 답한다 |
| S-14, S-15 | 띄우거나 읽을 수 없는 proto, AsyncAPI, 예시는 400 |
| S-16 | `DELETE /api/artifact/<제목>:<버전>`으로 gRPC, GraphQL, 이벤트 산출물을 지운다 |
| S-17 | 모의 서버의 Kafka 계정은 실제 토픽에 쓸 수 없다 |
| S-18 | 모의 응답의 `{{ uuid() }}`와 `{{ request.params[q] }}`를 바꾸고, 모르는 표현은 그대로 둔다 |

## 결과

2026-12-26에 실행했습니다.

| 서버 | 결과 |
|---|---|
| Microcks 1.16.0(제거 전의 기록) | R, C, G, P, E 75개 통과. G-14와 P-4는 섶다리와 다르게 동작했습니다. Microcks는 G-14에서 fragment 안의 inline fragment 필드를 뺐고, P-4에서 첫 예시로 답했습니다. |
| 섶다리 | 102개 통과 |

## 실행

저장소 루트에서 `examples/commerce/tools/run-local.sh`를 실행하고 `platform/`에서 아래 명령을 실행합니다.

```bash
export OJAK_CLIENT_ID=ojak-ci OJAK_CLIENT_SECRET=ojak-ci-temp-secret
../examples/commerce/tools/run-mock.sh
node seopdari/acceptance/run.mjs
```

## 확인하지 않는 것

- gRPC는 `ojak mock`이 등록하지 않습니다. 플랫폼이 관리하는 계약에 gRPC 서비스가 없습니다(proto는 이벤트 메시지만 정의합니다). `POST /api/artifact/upload`로 올립니다.
- Protobuf 이벤트는 등록하지 않습니다. JSON으로 보내면 구독자가 읽지 못합니다.
- 계약 테스트는 REST와 JSON 이벤트만 합니다. `ojak contract-test`와 포털은 아직 REST만 테스트합니다. 이벤트는 `/api/tests`를 직접 호출합니다.
- script 및 JSON body dispatcher, 지연, proxy, SOAP, Postman 산출물, Kafka 외의 이벤트 binding은 만들지 않았습니다. 템플릿 값은 REST와 이벤트에만 적용하고 GraphQL과 gRPC 응답에는 적용하지 않습니다.
