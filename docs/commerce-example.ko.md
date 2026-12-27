# 커머스 MSA 예시

[English](commerce-example.md)

직매입 상품과 입점 판매자의 상품을 함께 판매하는 쇼핑몰 예시입니다. 서비스 17개가 HTTP와 Kafka 토픽 21개로 통신합니다. Spring(Kotlin), Node.js, Go, Rust 서비스의 계약은 Ojak으로 검사합니다. Rust로 작성한 창고 단말은 REST API로 창고 관리 시스템(WMS)을 호출합니다.

## 실행

플랫폼만 실행하려면 [Ojak 빠른 시작](../README.ko.md#빠른-시작)을 참고하세요. 커머스 예시를 시작하기 전에 빠른 시작으로 실행한 서버를 중지합니다. 예시 인증 정보는 로컬에서만 사용합니다.

Bash, curl, `include`를 지원하는 Docker Compose v2와 Docker, Node.js 22.23.4 이상, npm, JDK 21, Go 1.27.5 이상, Rust와 Cargo를 설치합니다. Spring 프로젝트에는 Gradle 래퍼가 포함되어 있습니다. 저장소 루트에서 다음 명령을 실행합니다.

```sh
bash examples/commerce/tools/prepare-workspace.sh
cd examples/commerce
tools/run-local.sh
```

스크립트가 인프라를 시작하고 서비스 11개, 게이트웨이, 커머스 모의 서버를 빌드해 실행한 뒤 로컬 배포를 `prod` 환경에 기록합니다. `Ready`가 표시되면 다른 터미널에서 저장소 루트로 이동해 새 데이터베이스를 대상으로 시나리오 30개를 실행합니다.

```sh
cd examples/commerce/e2e
npm ci
npm run seed
npm test
```

이후 명령은 `examples/commerce/`에서 실행합니다. 플랫폼 계약 테스트에 필요한 섶다리는 서비스가 준비된 뒤 `tools/run-mock.sh`로 시작합니다. `mocks/`의 커머스 모의 서버는 별도로 실행됩니다. 배송 단계마다 걸리는 시간을 10초에서 1초로 줄이려면 `CARRIER_STEP=1s tools/run-local.sh`로 시작합니다.

첫 번째 터미널에서 Ctrl+C를 누르면 서비스 프로세스가 종료됩니다. 컨테이너는 `docker compose -f docker-compose.infra.yml --profile '*' down`으로 중지합니다. `-v`를 추가하면 프로젝트 볼륨과 데이터가 삭제됩니다. 데이터베이스를 초기화하기 전에 필요한 데이터를 백업하세요. 예시에는 스키마 마이그레이션 스크립트가 없습니다.

`terminal/`에서 `cargo run -- manual`로 명령을 직접 입력하거나 `cargo run -- auto`로 작업을 자동 처리합니다. `cargo run -- auto --offline`은 통신이 끊긴 상황을 재현합니다.

## 구성

| 폴더 | 내용 |
| --- | --- |
| `specs/` | 계약의 기준. OpenAPI 16개와 확장 필드를 적은 Overlay 12개, AsyncAPI 16개, GraphQL 1개, JSON Schema 16개, Protobuf 5개 |
| `services/spring` | order, payment, wms, claim, settlement |
| `services/inventory` | Rust |
| `services/shipping`, `services/point`, `services/promotion` | Go |
| `services/display`, `services/storefront-bff` | Node |
| `auth/` | 고객과 단말의 Keycloak realm 설정 `realm.json`, 공통 인증 게이트웨이 `gateway`(Go) |
| `terminal/` | Rust 단말 시뮬레이터 |
| `mocks/` | 구현하지 않은 서비스 6개와 PG의 모의 서버. OpenAPI를 읽어 응답 |
| `frontend/` | orval로 만든 코드를 쓰는 React 앱 2개 |
| `platform/` | CLI, 까치, 까마귀, 섶다리, 공통 런타임이 있는 `../../platform`으로 연결되는 링크. [배포 가이드](distribution.ko.md) 참고 |
| `conflicts/` | 계약 충돌을 일으키는 변경분 8개 |
| `e2e/` | 실행 중인 서비스를 호출하는 시나리오. 응답과 이벤트가 `specs/`와 일치하는지 검사 |
| `AGENTS.md`, `CLAUDE.md`, `.mcp.json`, `.codex/`, `.githooks/` | 저장소 루트에 있는 코딩 에이전트 실행 규칙, MCP 설정, 커밋 전 검사 |
| `tools/` | 전체 실행, CI 검사, 저장소 나누기 |

| 서비스 | 포트 |
| --- | --- |
| 인증 게이트웨이 | 8000 |
| storefront-bff | 8080 |
| display | 8081 |
| order | 8082 |
| payment | 8083 |
| wms | 8084 |
| inventory | 8085 |
| shipping | 8086 |
| promotion | 8095 |
| point | 8097 |
| claim | 8098 |
| settlement | 8100 |
| Apicurio Registry | 8070 |
| 커머스 모의 서버와 결제 대행사 대역 | 8090–8094, 8096, 8099 |
| Grafana | 3000 |
| 까마귀 포털(선택) | 3100 |
| Keycloak | 8180 |
| 섶다리(`platform/seopdari`, 선택) | 8586 |
| 공용 MCP 서버(선택) | 8770 |

Apicurio와 공용 MCP 서버의 포트는 인증 프록시가 열고, 섶다리는 토큰을 직접 확인합니다.

storefront-bff를 뺀 서버는 `api`, `domain`, `infrastructure`로 나눈 헥사고날 구조입니다. Spring과 Rust는 모듈의 의존성으로, Go와 Node는 import 검사 테스트로 의존 방향을 지킵니다. storefront-bff는 기능별 폴더로만 나눕니다.

Spring 서비스는 [Kotlin 코딩 규칙](https://kotlinlang.org/docs/coding-conventions.html)을 따르는 Kotlin으로 작성했고, 데이터베이스는 jOOQ로 접근합니다. jOOQ의 테이블 코드는 빌드할 때 `schema.sql`에서 만듭니다. 구조 규칙은 `services/spring/architecture-contract`에 Konsist 테스트로 두었습니다.

- in port는 메서드가 하나인 인터페이스입니다. 이름은 `{Resource}{Verb}QueryIn` 또는 `CommandIn`이고, `{Resource}{Verb}InPortAdapter`가 구현합니다.
- out port의 이름은 `{Resource}{Verb}Port`이고, `{Resource}{Verb}OutPortAdapter`가 구현합니다. 클래스 하나는 port 하나만 구현합니다.
- in port 구현체는 `@Transactional`을 쓰지 않습니다. 트랜잭션 경계를 `TransactionRunPort`로 정해 업무 데이터와 outbox를 함께 저장합니다.
- JDBC와 JPA를 쓰지 않습니다.

서비스의 테스트에서 `ArchitectureContractTest`를 상속하면 이 규칙이 실행됩니다. `services/spring`에서 `./gradlew test`로 실행하며, `./gradlew koverHtmlReport`는 생성 코드를 뺀 테스트 커버리지를 보여 줍니다.

## 인증

고객과 단말의 요청은 공통 인증 게이트웨이 `auth/gateway`를 지납니다. 토큰 발급은 Keycloak의 `commerce` realm이 맡고, 게이트웨이가 토큰을 확인합니다. 서비스는 로그인과 토큰 서명을 다루지 않습니다.

| 요청 | 게이트웨이 주소 | 받는 서비스 | 토큰 |
| --- | --- | --- | --- |
| 고객 | `http://localhost:8000/storefront/api/v1` | storefront-bff | authorization code와 PKCE로 로그인해 받은 고객 토큰 |
| 단말 | `http://localhost:8000/wms/api/v1` | wms | `POST /device-sessions`가 돌려주는 단말 토큰 |
| 화면 조회 | `http://localhost:8000/display/graphql` | display | 필요 없음 |

- 게이트웨이가 인증 서버의 공개 키를 받지 못하면 401 대신 503으로 답합니다. 클라이언트가 로그인을 버리지 않게 하기 위해서입니다.
- 게이트웨이는 토큰의 서명, 발급자, 만료 시각, 대상(`aud`)을 확인합니다. 확인이 끝나면 토큰을 빼고 `X-Member-Id` 또는 `X-Device-Id`와 자신의 서비스 키를 넣어 서비스에 보냅니다. 클라이언트가 같은 이름의 헤더를 보내면 지웁니다.
- 로그인 없이 호출하는 API는 `auth/gateway/config.yaml`의 `public`에 적습니다. 적지 않은 API는 토큰이 없으면 401로, 등록하지 않은 경로는 404로 거절합니다.
- storefront-bff의 모든 API와 WMS의 단말 API는 게이트웨이의 서비스 키가 있는 요청만 받습니다. 서비스 주소로 직접 보내면 거절합니다.
- 서비스끼리의 호출은 게이트웨이를 지나지 않고 서비스 키로 인증합니다. 게이트웨이가 멈춰도 결제 확정이나 출고처럼 서비스 사이에서 이어지는 처리는 계속됩니다.
- 회원 가입은 회원 서비스가 받고, 계정과 비밀번호는 Keycloak에 저장합니다. 단말은 단말 ID와 키로 로그인하고, WMS가 이 값을 Keycloak에 보내 토큰을 받습니다. 작업자는 WMS가 단말마다 한 명씩 저장하므로, 같은 단말에서 다른 작업자가 로그인하면 앞의 작업자를 대신합니다. 앞의 작업자가 받은 토큰으로 보낸 요청도 이때부터 새 작업자의 작업으로 기록합니다.
- 직원용 도구는 `platform` realm을 씁니다. 사용자, 서명 키, 로그인 정책을 realm마다 따로 관리합니다. 예시에서는 Keycloak 서버 하나에 두었고, 서버를 나누려면 게이트웨이 설정과 WMS의 `AUTH_TOKEN_URL`처럼 발급 주소를 적은 곳을 바꿉니다.

`auth/realm.json`은 Keycloak 컨테이너를 처음 만들 때만 읽습니다. 파일을 고쳤으면 `docker compose -f docker-compose.infra.yml up -d --force-recreate keycloak`으로 다시 만듭니다. 이때 회원 가입으로 만든 계정은 사라집니다.

## 연동 지원 플랫폼 Ojak

계약 등록, 연동 코드 생성, 배포 전 확인, 토픽 관리, 포털은 `platform/`에 있습니다. 명령과 설정은 [platform/README.ko.md](../platform/README.ko.md)에 정리했습니다. 상황별 사용 방법은 [사용 사례](../platform/docs/use-cases.ko.md)에 있습니다. 아래 계약 검사는 Kafka와 레지스트리를 실행한 상태에서 진행합니다.

```sh
tools/ci.sh
node platform/ojak.js --help
```

`ojak`은 등록된 계약으로 연동 코드를 만들어 `generated/`에만 넣습니다. 이 폴더는 직접 고치지 않고 `ojak update`로 다시 만듭니다. 주소는 프로젝트가 소유한 `ClientConfiguration`이나 `clients` 파일에 있습니다. 시간 제한과 재시도는 `ojak`이 스펙과 공통값으로 정합니다.

코드 생성기를 적용하면서 바꾼 점입니다.

- 응답 코드로 200과 204를 함께 쓰는 API는 생성 코드에서 구분하기 어렵습니다. 그래서 WMS의 `claim-next`가 항상 200으로 응답하게 바꿨습니다.
- TypeScript 생성 코드는 Node의 타입 제거 기능만으로는 실행되지 않아 `tsx`로 실행합니다.
- AsyncAPI의 Protobuf 파서는 파일 하나에 최상위 메시지 하나만 받습니다. 그래서 이벤트마다 파일을 나눴습니다.

## 결제와 취소의 예외 상황

- PG의 승인 응답을 받지 못하면 결제는 `CONFIRMING` 상태로 남습니다. 결제 서비스가 10초 뒤부터 PG에 결과를 물어 결제를 확정합니다. 1분이 지나도 승인 기록이 없으면 승인되지 않은 것으로 처리합니다.
- 환불은 DB에 먼저 저장하고 PG에 보냅니다. PG가 실패하면 성공할 때까지 간격을 늘려 다시 보냅니다.
- 하루 한 번 PG의 거래 내역과 결제 기록을 비교하고, 다른 거래를 `pg_mismatch` 테이블에 남깁니다. `tools/run-local.sh`에서는 5초마다 비교합니다.
- 상품 일부가 결품이면 그 상품만 취소해 환불하고 나머지는 출고합니다. 할인은 그 상품에 적용한 할인에서 취소한 수량의 비율만큼 빼고 환불하며, 배송비는 환불하지 않습니다.
- 부분 취소는 `order.cancelled.v1`로 표현할 수 없어 `v2`를 추가했습니다. 주문 서비스는 전체 취소를 두 토픽에 모두 보내고, 부분 취소는 `v2`에만 보냅니다. 예시의 구독 서비스는 모두 `v2`로 옮겼습니다.

## 쿠폰, 적립금, 반품

- 주문은 쿠폰과 적립금을 20분 동안 예약하고, 결제가 끝나면 예약이 사용으로 바뀝니다. 주문이 중간에 끊기면 예약은 기한이 지나 스스로 풀립니다. 같은 주문을 다시 보내면 기존 예약을 이어서 씁니다.
- 이미 쓴 쿠폰으로 금액을 계산하면 할인은 0원입니다. 다른 주문이 예약한 쿠폰인지는 주문할 때 확인하고, 쓸 수 없으면 `COUPON_UNAVAILABLE`로 거절합니다.
- 취소는 `claim`이 물류센터의 출고를 먼저 막고 주문을 취소합니다. 피킹을 시작했으면 `PICKING_STARTED`로 거절합니다. 두 서비스가 응답하지 않으면 신청을 `REQUESTED`로 접수해 두고 5초마다 이어서 처리합니다.
- 반품은 배송이 끝난 뒤 구매 확정 전까지 신청할 수 있습니다. 검수에서 인정한 수량만 환불합니다. 할인은 그 상품에 적용한 할인에서 반품한 수량의 비율만큼 빼고, 카드로 받은 돈부터 돌려주고 모자라면 적립금으로 돌려줍니다.
- 전체를 취소하면 쿠폰을 돌려줍니다. 부분 취소와 반품에서는 돌려주지 않습니다.
- 확정과 취소는 토픽이 달라 순서가 바뀔 수 있습니다. 쿠폰과 적립금 서비스는 취소가 먼저 와도 뒤늦은 확정으로 쿠폰이나 적립금을 쓰지 않습니다.

## 쿠폰 합산과 비용 분담

쿠폰의 할인 방식과 적용 대상은 발행 조건(campaign)에 정합니다. 운영자는 `PUT /campaigns/{campaignId}`로 조건을 등록하고 `POST /campaigns/{campaignId}/coupons`로 회원에게 발급합니다. 등록한 조건은 바꿀 수 없으며, 할인을 바꾸려면 새 번호로 등록합니다.

| 항목 | 규칙 |
| --- | --- |
| 1차 쿠폰(`FIRST`) | 판매 금액에 적용합니다. 상품마다 한 장까지 쓸 수 있고, 대상이 겹치지 않으면 한 주문에 여러 장을 씁니다. |
| 2차 쿠폰(`SECOND`) | 1차 할인을 뺀 금액에 적용합니다. 주문마다 한 장까지 씁니다. 가입 쿠폰 3,000원이 2차 쿠폰입니다. |
| 함께 쓸 수 없는 쿠폰 | `combinable`이 `false`인 1차 쿠폰을 적용한 상품은 2차 쿠폰의 대상에서 빠집니다. 2차 쿠폰이 `false`이면 1차 쿠폰을 적용하지 않은 상품에만 적용합니다. |
| 할인 방식 | 정액(`AMOUNT`)과 정률(`RATE`)이 있습니다. 정률에는 최대 할인 금액을 정합니다. |
| 적용 대상 | 전체, 상품, 셀러, 상품 그룹, 셀러 그룹 가운데 하나입니다. 그룹은 `PUT /target-groups/{groupId}`로 등록하고, 주문할 때 그룹에 든 상품이나 셀러에 적용합니다. |
| 최소 금액 | 적용 대상 상품의 금액만 더해 비교합니다. |
| 비용 분담률 | 플랫폼과 셀러가 부담하는 비율입니다. 합은 100입니다. 직매입 상품의 할인은 플랫폼이 모두 부담합니다. |

- 할인은 적용 대상 상품에 금액의 비율로 나눠 주문에 저장합니다. 취소, 반품, 정산은 모두 이 값을 씁니다.
- 1차 쿠폰이 같은 상품에 겹치거나 2차 쿠폰이 두 장이면 `COUPON_NOT_COMBINABLE`로, 할인을 받지 못하는 쿠폰이 있으면 `COUPON_NOT_APPLICABLE`로 주문을 거절합니다.
- 금액을 계산한 뒤 예약하기 전에 그룹이 바뀌어 할인이 달라지면 `QUOTE_CHANGED`로 거절합니다.
- 셀러가 부담하는 금액은 쿠폰 예약의 응답과 `order.completed` 이벤트에만 있습니다. 고객 화면으로 가는 응답에는 넣지 않습니다.

## 주간 셀러 정산

`settlement`는 `order.completed` 이벤트로 입점 셀러의 판매를 모읍니다. 매일 한국 시간 3시에 마지막으로 끝난 주를 정산합니다. 정산 주는 월요일부터 일요일까지이고, 구매 확정한 시각으로 정합니다.

```text
수수료 = (판매 금액 - 셀러 부담 할인) × 수수료율, 원 미만은 버림
지급액 = 판매 금액 - 셀러 부담 할인 - 수수료
```

- 플랫폼이 부담한 할인은 지급액에서 빼지 않습니다. 지급 예정일은 정산 주가 끝난 뒤의 금요일입니다.
- 정산서는 셀러마다 한 주에 하나입니다. 배치를 다시 실행하면 정산서가 없는 셀러만 처리하므로, 월요일에 실패한 셀러는 다음 날 정산합니다. 직접 실행하려면 `POST /settlement-runs`를 호출합니다.
- 정산서를 만든 뒤에 도착한 판매는 다음 정산서에 넣고 `carriedOver`로 표시합니다.
- 구매 확정한 날에 적용할 수수료율이 없으면 그 판매는 정산하지 않고 `waitingForTerms`로 알립니다. 수수료율은 `PUT /sellers/{sellerId}/terms/{effectiveFrom}`로 등록합니다. 이미 정산한 판매에 적용한 수수료율은 바꿀 수 없습니다.
- 구매 확정한 주문은 반품할 수 없으므로, 지급한 금액을 다시 빼는 처리는 없습니다.

## 분산 추적

HTTP 요청과 이벤트에 W3C `traceparent` 헤더를 전달합니다. 서비스는 이벤트를 outbox에 저장할 때 헤더 값도 저장하고, 발행할 때 그 값을 넣습니다. 그래서 발행이 늦어져도 추적이 이어집니다. 주문에서 배송까지 네 언어의 서비스가 같은 추적 ID를 쓰며, http://localhost:3000 의 Grafana에서 볼 수 있습니다.

## 관측

지표는 Mimir, 로그는 Loki, 추적은 Tempo에 저장하고 화면은 Grafana로 통일했습니다. Alloy가 서비스의 추적(OTLP)과 로그 파일을 받아 나눠 보냅니다. 요청 수와 응답 시간은 Tempo가 추적에서 계산해 Mimir에 씁니다. Grafana의 "서비스 상태" 대시보드에서 오류를 찾고, 오류 로그의 "추적 보기"를 누르면 그 요청의 추적이 열립니다. 설정은 `observability/`에 있습니다.

결제 만료 처리나 배송 단계 진행처럼 예약 작업이 시작한 처리에는 새 추적 ID가 생깁니다. Rust 단말은 헤더를 보내지 않으므로 단말의 요청은 WMS에서 추적이 시작됩니다.

## 단순화한 부분

- 서비스 자격 증명은 `X-Service-Key: temp-<service>-key`, 단말의 키는 `temp-<terminal ID>`입니다. 서버는 서비스 키의 형식만 확인하므로, 형식을 아는 호출자는 게이트웨이의 키도 만들 수 있습니다. 실제 환경에서는 서비스 사이를 mTLS로, 단말을 기기 인증서로 인증하고, 서비스의 포트는 게이트웨이와 다른 서비스에만 엽니다. 이 상태로 외부에 열면 안 됩니다.
- 모의 서버는 이벤트를 발행하지 않고, PG를 빼면 상태도 없습니다. 상품 변경과 회원 가입 이벤트는 `e2e/`가 대신 발행합니다.
- 쿠폰 발행 조건과 셀러의 수수료율은 운영 API로만 등록합니다. 운영 화면은 없습니다. 적립금은 구매 확정할 때 결제 금액의 1%를 쌓습니다. 반품으로 돌려준 금액에는 쌓지 않습니다.
- 반품은 신청하면 바로 승인합니다. 상담원이 확인하는 화면은 없습니다.
- Node, Go, Rust는 받은 HTTP 요청의 구간만 추적으로 보냅니다. 다른 서비스나 DB를 호출한 구간까지 보려면 OpenTelemetry SDK를 적용해야 합니다.
- Kafka 계정은 서비스마다 다르지만 비밀번호가 `temp-<service>-kafka`이고, 기본 구성은 통신을 암호화하지 않습니다. TLS와 SCRAM을 쓰는 방법은 [Kafka 연결 설정](../platform/docs/events.ko.md)에 있습니다.
- 서비스는 환경 변수 `SERVICE_KEY`(다른 서비스를 호출할 때)와 `KAFKA_PASSWORD`가 없으면 시작하지 않습니다. 개발용 값은 `tools/run-local.sh`가 넣습니다.
- 레지스트리는 계약의 등록과 검사에만 씁니다. 서비스는 실행 중에 레지스트리를 호출하지 않습니다.
- Apicurio, 섶다리, 포털은 Keycloak을 사용합니다. 예시에서 Grafana는 익명 접근을 허용합니다.
- 게이트웨이와 Keycloak은 HTTP로만 실행해 보았습니다. 요청 횟수 제한은 없고, 쿠버네티스 매니페스트도 만들지 않았습니다.
- 출고 하나는 상자 하나로 보내고, 상품마다 보관 위치가 하나입니다.
- `NEEDS_REVIEW` 스캔은 WMS의 `scan` 테이블에 남습니다. 확인 화면은 없습니다.
- 정산서에는 부가세와 배송비를 넣지 않습니다. 셀러에게 돈을 보내는 기능과 세금계산서도 없습니다.
- 서비스별 Docker 이미지는 만들지 않았습니다.
