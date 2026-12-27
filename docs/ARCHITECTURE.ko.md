# 아키텍처

[English](ARCHITECTURE.md)

Ojak은 서비스의 API와 이벤트 계약을 레지스트리에 모으고, 계약에서 연동 코드를 생성하며, 배포하기 전에 변경의 영향을 확인합니다. 서비스는 실행 중에 Ojak이나 레지스트리를 호출하지 않습니다.

이 문서에서 서비스, 명세, 인프라 경로의 기준은 `examples/commerce/`입니다. `platform/` 경로는 저장소 루트를 기준으로 합니다.

## 구성 요소

```mermaid
flowchart LR
  subgraph repos["Service repositories"]
    specs["specs/ and ojak.yaml"]
    code["generated/ client and event code"]
  end
  subgraph tools["Ojak"]
    cli["ojak CLI"]
    mcp["ojak MCP server"]
    portal["Kkamagwi portal"]
  end
  subgraph platform["Platform services"]
    proxy1["Kkachi"] --> registry["Apicurio Registry"]
    mocks["Seopdari mock service"] --> db[("PostgreSQL")]
    kc["Keycloak"]
  end
  agent["Coding agent"] --> mcp
  specs --> cli
  cli --> code
  mcp --> core["Shared contract logic"]
  cli --> core
  core --> proxy1
  core --> mocks
  portal --> proxy1
  portal --> mocks
  cli -. login .-> kc
  proxy2["Kkachi with login"] --> portal
  proxy2 -. login .-> kc
  portal -. login .-> kc
  cli --> kafka[("Kafka topics and ACLs")]
```

| 구성 요소 | 폴더 | 역할 |
| --- | --- | --- |
| ojak CLI | `platform/lib`, `platform/main.js` | 계약 등록, 코드 생성, 영향 확인, 토픽 계획 |
| ojak MCP 서버 | `platform/lib/mcp.js` | 같은 기능을 코딩 에이전트의 도구로 제공. 로컬 또는 공용으로 실행 |
| 포털 서버(까마귀) | `platform/portal`, `platform/lib/portal-server.js` | 계약 목록을 화면과 API로 제공, 모의 서버 호출, 계약 테스트 |
| 까치(인증 프록시) | `platform/kkachi` | Apicurio와 공용 MCP 서버의 토큰 검증. 별도 인스턴스에서 포털 로그인 처리 |
| 섶다리(모의 서버) | `platform/seopdari` | 토큰 검증, 모의 응답 제공, 계약 테스트 실행, PostgreSQL에 데이터 저장 |
| 공통 코드 | `platform/runtime` | Java와 Kotlin, Go, Rust, Node의 시간 제한과 재시도, 오류 분류, 추적, Kafka 구독 |
| 제품별 어댑터 | `platform/lib/adapters` | Apicurio, 섶다리, Keycloak, GitLab의 API 호출을 분리 |

## 계약의 흐름

[GitLab CI 템플릿](../platform/ci/)은 아래 절차를 지원합니다. [GitHub Actions 워크플로](../.github/workflows/ci.yml)는 이 저장소를 테스트합니다. 배포에 필요한 도구와 서비스는 [배포 가이드](distribution.ko.md)를 참고하세요.

```mermaid
flowchart LR
  a["Edit the spec"] --> b["MR checks: lint, registry rules, impact"]
  b --> c["Merge: ojak publish and ojak mock"]
  c --> d["Consumers: ojak update"]
  d --> e["Deploy gate: can-i-deploy"]
  e --> f["record-deploy"]
```

1. 제공 서비스가 스펙을 고칩니다. 확장 필드는 옆의 OpenAPI Overlay 파일에 적습니다.
2. MR에서 `ojak lint`, 레지스트리의 호환성 규칙, 배포한 것으로 기록된 버전에 대한 `ojak impact`를 실행합니다.
3. 병합하면 CI가 계약을 등록하고 섶다리에 예시를 올립니다.
4. 사용 서비스는 `ojak.yaml`에 쓰는 API와 필드를 적습니다. `ojak update`는 그 부분의 코드만 생성합니다.
5. CI는 `ojak can-i-deploy`로 대상 환경의 계약 호환성을 검사합니다. 기본 정책에서는 차단 사유가 있으면 운영 환경 검사가 실패합니다. CI는 `ojak record-deploy`로 배포 중인 버전과 완료 후 실행 중인 버전을 기록합니다.

아직 합의하지 않은 API는 제안으로 올립니다. `ojak propose`가 별도 그룹에 저장하고 별도의 모의 API 주소를 제공하며, 사용 서비스는 `ojak add --proposal`로 먼저 개발합니다.

## 데이터의 원본

| 데이터 | 원본 |
| --- | --- |
| 계약 | 제공 서비스 저장소의 `specs/`. 게시된 버전은 Apicurio |
| 서비스별 사용 범위 | 사용 서비스 저장소의 `ojak.yaml` |
| 배포 상태 | Apicurio의 배포 기록 |
| 플랫폼 규칙 | `platform/policy.yaml` |
| 사용자와 역할 | Keycloak(예시는 `platform/auth/realm.json`) |

포털 서버 까마귀는 레지스트리와 `platform/catalog.yaml`(서비스 설명, 담당자, 도메인, 검색 동의어)을 읽어 메모리에 사본을 두고, 30초마다 레지스트리와 비교합니다. 데이터베이스는 없습니다.

## 커머스 예시

서비스 17개와 Kafka 토픽 21개로 구성합니다. 11개 서비스는 실제 코드로 실행하고, `catalog`, `member`, `cart`, `search`, `review`, `notification`은 모의 서버이며, PG는 대역입니다. Rust로 만든 창고 단말 시뮬레이터가 `wms`를 호출합니다.

```mermaid
flowchart LR
  web["web, web-tracking"] --> gw["auth gateway (Go)"]
  gw --> bff["storefront-bff (Node)"]
  gw --> display["display (Node, GraphQL)"]
  bff --> order["order (Kotlin)"]
  bff --> others["member, search, cart, review, notification"]
  bff --> more["payment, point, claim, shipping, promotion, inventory"]
  display --> catalog["catalog, search, review, promotion, inventory"]
  order --> payment["payment (Kotlin)"]
  order --> stock["inventory (Rust), promotion and point (Go), member, catalog"]
  claim["claim (Kotlin)"] --> order
  claim --> wms["wms (Kotlin)"]
  wms --> order
  wms --> shipping["shipping (Go)"]
  shipping --> order
  terminal["warehouse terminal (Rust)"] --> gw
  gw --> wms
  settlement["settlement (Kotlin)"]
```

서비스는 outbox 테이블을 거쳐 이벤트를 발행하고 공용 Kafka 클러스터에서 구독합니다. `settlement`는 다른 서비스를 REST로 호출하지 않고, `order.completed` 이벤트를 모아 매주 셀러를 정산합니다. 직접 구현한 11개 서비스 중 `storefront-bff`를 제외한 10개는 각자 PostgreSQL 데이터베이스를 둡니다. `wms`, `inventory`, `shipping`, `display`, `storefront-bff`는 Redis도 씁니다. 토픽 목록과 토픽별 발행, 구독 서비스는 `specs/asyncapi/`에 있습니다.

서비스 안에서는 `api`가 요청과 이벤트를 받고, `domain`이 규칙과 포트를 정의하며, `infrastructure`가 포트를 구현합니다. `storefront-bff`는 호출을 전달하는 서비스라서 기능별 폴더로만 나눕니다.

## 인증과 관측

고객과 창고 단말의 요청은 공통 게이트웨이(`auth/gateway`)로 들어옵니다. Keycloak의 `commerce` realm이 토큰을 발급하고, 게이트웨이가 토큰을 확인한 뒤 회원 ID나 단말 ID를 헤더에 넣어 서비스에 전달합니다. 서비스는 로그인을 처리하지 않습니다([커머스 예시의 인증](commerce-example.ko.md#인증)). 직원용 도구는 별도의 `platform` realm을 씁니다. 포털과 CLI는 이 realm으로 로그인하고, CI는 권한을 나눈 서비스 계정을 씁니다([로그인과 권한](../platform/docs/access.ko.md#로그인과-권한)). 예시 서비스 사이의 호출은 예시 값인 `X-Service-Key`를 씁니다. 실제로 배포할 때는 mTLS 같은 방식으로 바꿔야 합니다.

추적(HTTP 요청과 이벤트의 W3C `traceparent`), 로그, 지표는 Grafana Alloy를 거쳐 Tempo, Loki, Mimir에 저장합니다.

## 한계

[커머스 예시의 단순화 범위](commerce-example.ko.md#단순화한-부분)와 [호환성 규칙](../platform/docs/compatibility.ko.md#호환성-규칙)에서 검사 범위와 제약을 확인할 수 있습니다.
