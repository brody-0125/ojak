# 연동 지원 플랫폼 Ojak

[English](README.md). 상황별 사용 방법은 [사용 사례](docs/use-cases.ko.md)에 있습니다.

명령줄 도구 `ojak`으로 계약 등록, 연동 코드 생성, 배포 전 확인, 토픽 관리를 합니다. 계약의 원본은 `specs/`입니다. 등록한 계약과 배포 기록은 Apicurio Registry에 저장합니다. 서비스는 실행 중에 레지스트리를 호출하지 않습니다.

CLI는 `(cd platform && npm ci && npm link)`로 설치합니다. 배포용 압축 파일은 `(cd platform && npm pack)`으로 만듭니다.

아래 예시에서 `ojak` 명령은 `examples/commerce/`에서 실행합니다. `examples/` 또는 `platform/`으로 시작하는 스크립트는 저장소 루트에서 실행합니다.

## 주제별 가이드

- [설치 및 설정](docs/setup.ko.md)
- [계약 명세](docs/specifications.ko.md)
- [계약 수명 주기](docs/lifecycle.ko.md)
- [코드 생성](docs/generation.ko.md)
- [런타임 패키지 및 실패 처리](docs/runtime.ko.md)
- [MCP 및 프런트엔드 연동](docs/agents.ko.md)
- [CI 및 상호 운용성](docs/ci.ko.md)
- [이벤트 및 데이터 계약](docs/events.ko.md)
- [인증 및 모의 서버](docs/access.ko.md)
- [포털 운영](docs/portal.ko.md)
- [레지스트리 및 호환성](docs/compatibility.ko.md)
- [로컬 검증](docs/testing.ko.md)

## 하려는 일과 명령

| 하려는 일 | 명령 |
| --- | --- |
| 처음 쓰거나 로그인이 만료됐을 때 로그인하기 | `ojak login`. 이 컴퓨터의 브라우저를 쓸 수 없으면 `ojak login --device`. 예시 계정은 [로그인과 권한](docs/access.ko.md#로그인과-권한)에 있습니다 |
| 프로젝트에 ojak 설정하기 | 프로젝트 폴더에서 `ojak init` |
| 로그인, 서버, 프로젝트 설정이 정상인지 확인하기 | `ojak status` |
| ojak을 업데이트한 뒤 에이전트 규칙과 커밋 훅 갱신하기 | `ojak init --refresh` |
| 다른 서비스의 API와 이벤트 찾기 | `ojak search 주문 취소`, `ojak show order-openapi cancelOrder` |
| 코드를 생성한 뒤에 바뀐 내용 보기 | 프로젝트 폴더에서 `ojak diff order-api` |
| 계약의 두 버전 비교하기 | `ojak diff order-openapi --from 1 --to 2` |
| 계약을 쓰는 서비스와 필드 찾기 | `ojak users commerce.order.confirmed.v1`. 필드 하나를 지우기 전에 읽는 서비스를 보려면 `ojak users order-api getOrder --fields 'lines[].unitPrice'` |
| 새 명세 제안하기 | `ojak propose related-products --url <MR 주소>` |
| 제안된 명세로 먼저 개발하기 | `ojak add catalog-api --proposal related-products --operations getRelatedProducts` |
| 다른 서비스의 API 연결하기 | `ojak add catalog-api --service order --operations getProduct` |
| 쓰는 필드 적기 | `ojak fields catalog-api getProduct --only name,skus[].price` |
| 이벤트 구독하기 | `ojak request subscribe commerce.order.completed.v1 --service shipping --purpose "이유"`. 이벤트를 처음 쓰는 서비스는 `--team 전시팀`처럼 소유 팀도 지정. 서비스 폴더에서는 `--service`를 생략할 수 있음. 이어서 `ojak update`를 실행하면 타입을 만들고 이벤트를 받는 코드의 예시를 출력. 구독을 그만둘 때는 `specs/asyncapi/<서비스>.yaml`의 `receive` 작업과 `ojak.yaml`의 `events` 항목을 지우고 `ojak update` 실행 |
| 새 토픽 신청하기 | `ojak request topic commerce.order.address-changed.v1 --service order --format json --key orderId --purpose "목적"` |
| 새 계약 버전으로 연동 코드 다시 만들기 | `ojak update <서비스>` |
| 스펙을 고친 MR 검사하기 | `examples/commerce/tools/ci.sh` |
| 지금 배포해도 되는지 확인하기 | `ojak can-i-deploy order --env prod` |
| 배포한 버전 기록하기 | `ojak record-deploy order --env prod --revision <커밋>` |
| 더는 실행되지 않는 이전 버전을 기록에서 빼기 | `ojak retire terminal --env prod --revision 1.0` |
| 예시 없이 필요한 서버만 실행하기 | `platform/local/up.sh <specs가 있는 폴더>`. 아래 [개발용 서버 실행](docs/setup.ko.md#개발용-서버-실행)을 따릅니다 |
| 스펙으로 모의 서버 준비하기 | `examples/commerce/tools/run-mock.sh`. 예시 저장소가 아니면 `platform/local/mock.sh <specs가 있는 폴더>`. 스펙을 고쳐 등록한 뒤에는 `ojak mock` |
| 호출하는 서비스의 모의 서버 주소 찾기 | 프로젝트 폴더에서 `ojak mock --list` |
| 모의 서버에서 오류 응답 받기 | 요청에 `Prefer: code=404` 헤더 추가. 명세에 있는 상태 코드만 받을 수 있음 |
| 이벤트를 받는 코드에 예시 이벤트 보내기 | `ojak send-event commerce.order.completed.v1`. 값을 바꾸려면 `--data event.json`. 이 컴퓨터의 Kafka에만 보냅니다 |
| 실행 중인 서비스가 스펙대로 응답하는지 테스트하기 | `ojak contract-test inventory --endpoint http://localhost:8085/api/v1`. 읽기 요청만 보내며, 데이터를 바꾸는 API는 `--operations`에 이름을 적어야 테스트합니다. 서비스 키는 `OJAK_SERVICE_KEY` 환경 변수로 줍니다. 없으면 `policy.yaml`에 적은 개발용 키를 씁니다. 로그인한 고객만 쓰는 API는 아래 [토큰이 필요한 API의 계약 테스트](#토큰이-필요한-api의-계약-테스트)를 따릅니다 |
| 선언하지 않은 사용 찾기 | `ojak usage --lookback 1h` |
| 실제 메시지를 계약과 비교하기 | `ojak data-contracts check` |
| 코딩 에이전트에 연결하기 | `ojak init`이 만드는 MCP 설정 사용 |
| 포털 빌드하기 | `platform`에서 `npm install`을 하고 `cd portal && npm install && npm run build` |
| 로그인이 필요한 포털 열기 | 빌드한 뒤 저장소 최상위 폴더에서 `docker compose -f docker-compose.infra.yml --profile portal up -d kkamagwi-kkachi`를 실행하고 http://localhost:3100 을 엽니다. 처음 시작할 때는 약 15초가 걸립니다. 다시 빌드한 뒤에는 `docker compose -f docker-compose.infra.yml --profile portal restart kkamagwi`를 실행합니다 |
| 화면을 개발할 때 로그인 없이 포털 열기 | 빌드한 뒤 `ojak portal`. 같은 포트를 쓰므로 컨테이너를 먼저 멈추거나 `--port 3101`을 붙입니다 |

프로젝트 폴더에서 실행하면 `--service`를 생략할 수 있습니다. 명령마다 받는 인자와 옵션은 `ojak <명령> --help`로 확인합니다. 없는 옵션이나 잘못된 값을 적으면 명령을 실행하지 않고 멈춥니다. 레지스트리, Keycloak, 모의 서버가 30초 안에 응답하지 않으면 어느 서버인지 알리고 멈춥니다. 이 시간은 `OJAK_HTTP_TIMEOUT_MS`로 바꿉니다.

### 토큰이 필요한 API의 계약 테스트

스펙의 `security`가 토큰을 요구하는 API에는 `ojak contract-test`가 테스트용 계정의 토큰을 보냅니다. storefront-bff는 게이트웨이의 요청만 받으므로 `--endpoint`에 게이트웨이 주소를 적습니다.

```sh
export OJAK_TEST_CUSTOMER_SECRET=contract-test-temp-secret   # 예시의 개발용 값
node platform/ojak.js contract-test storefront-bff --endpoint http://localhost:8000/storefront/api/v1 --with orderId=<주문 번호>
```

- `policy.yaml`의 `contractTest.tokens`에 발급 서버와 클라이언트를 적으면 실행할 때마다 새 토큰을 받습니다. 왼쪽 이름은 스펙의 security scheme입니다. 예시의 `contract-test` 클라이언트는 테스트용 회원 한 명의 토큰만 받습니다.
- 토큰을 직접 주려면 `OJAK_BEARER_TOKEN` 환경 변수를 씁니다. 두 설정이 모두 있으면 이 값을 씁니다. 토큰이 셸 기록에 남지 않도록 값을 받는 옵션은 두지 않았습니다.
- 토큰이 필요한데 얻을 방법이 없으면 테스트를 시작하지 않고 해당 API를 알립니다. 토큰은 필요한 API에만 보내고 출력에 넣지 않습니다.
- 모의 서버는 계약 테스트에서 보낸 헤더를 저장하지 않습니다. 테스트에는 전용 계정과 수명이 짧은 토큰을 씁니다. 예시의 토큰은 30분 뒤 만료됩니다.
- 주문 번호는 테스트용 회원의 주문이어야 합니다. `node e2e/demo.js order`가 주문을 만들고 번호를 출력합니다.
- `--with`의 값은 그 테스트의 요청에만 넣고, 모의 서버가 답하는 예시는 바꾸지 않습니다. 적지 않은 파라미터에는 `policy.yaml`의 `contractTest.values`나 스펙의 예시를 보냅니다. 포털에서는 `요청에 넣을 값`에 적습니다.
- 포털의 계약 테스트 화면에서는 토큰을 입력란에 넣습니다. 입력한 토큰은 브라우저에 저장하지 않습니다.

### 기능에 필요한 API 찾기

기능을 계획할 때는 필요한 것을 한 번에 검색합니다. 필요한 것마다 `--any`를 하나씩 주고, 같은 뜻의 낱말은 쉼표로 구분합니다.

```sh
ojak search --any 재고,stock --any 푸시,push --caller order
```

결과는 필요한 것마다 후보를 8개까지 보여 준 뒤, API마다 요약, 필수 입력, 응답 필드, 구현 상태를 한 번씩 적습니다. 필드 이름, 필드 설명, 계약 제목도 검색합니다. OpenAPI 파라미터의 필수 입력과 검색 대상 설명은 경로 공통 파라미터의 재정의를 포함해 각 연산에 실제 적용되는 선언을 기준으로 합니다. 선택적인 요청 본문의 필드는 필수 입력에 포함하지 않으며, 필수 요청 본문은 선언된 모든 미디어 타입에서 공통으로 요구하는 필드만 표시합니다. `body`만 표시되면 본문은 필수지만 모든 미디어 타입에서 공통으로 요구하는 개별 필드는 없다는 뜻입니다. 선택 필드와 미디어 타입별 필드는 계속 검색할 수 있습니다. `--caller`를 주면 그 서비스가 이미 쓰는지, 권한이 필요한지, 브라우저 앱이라 BFF가 필요한지 함께 알려 줍니다. 묶음의 나머지 후보는 `--offset`으로 읽고, `--outline`은 모든 API와 이벤트의 이름과 요약을 나열합니다.

`ojak show <계약> <API> --caller <서비스> --fields 'items[].imageUrl'`은 다음 할 일도 출력합니다. 추가할 수 있으면 `ojak.yaml`에 이미 선언한 필드를 남기는 `ojak add` 명령을 출력합니다. 추가할 수 없으면 대신 할 일을 안내합니다. 소유 팀에 권한을 요청하거나, BFF를 만들거나, 이벤트를 구독하거나, `ojak init`을 먼저 실행합니다.

MCP에서는 `search_contracts`가 같은 조건(`anyOf`, `caller`, `offset`, `outline`)을 받고, `get_contract`가 `items`로 여러 API를 한 번에 읽습니다. `plan_feature` 프롬프트와 `ojak init`이 만드는 `AGENTS.md`는 `init/procedure.md`의 같은 절차, 판정, 선택 기준을 에이전트에게 전달합니다.

### 의미 변경

`ojak impact`, `check_impact`, `check_draft`, `compare_versions`는 `meaningChanges`도 알려 줍니다. 타입은 그대로인데 설명, 예시, 기본값, `deprecated` 표시가 바뀐 곳과 그 자리를 쓰는 서비스입니다. `ojak`은 깨지는지 판정하지 않으므로 판정 결과와 종료 코드는 바뀌지 않습니다. 에이전트가 판단한 내용(MCP prompt `review_meaning`)은 `ojak impact --judgments <파일>`로 보여 주며, 필요한 근거가 있는지만 확인합니다. 병합한 뒤에는 `ojak diff <계약> --from <버전> --caller <서비스>`로 그 서비스가 쓰는 필드의 변경을 봅니다. CI의 `ojak:impact` 작업은 같은 결과를 `ojak-impact.json` 아티팩트로 남깁니다. OpenAPI 파라미터는 경로 공통 파라미터의 재정의를 포함해 각 연산에 실제 적용되는 선언을 기준으로 비교합니다.

### 없앨 API와 필드

API나 필드를 없앨 계획이면 먼저 스펙의 그 자리에 `deprecated: true`를 적고(Protobuf는 `[deprecated = true]`, GraphQL은 `@deprecated`) 설명에 대신 쓸 것을 적으세요. 그러면 사용하는 서비스가 아래 명령에서 이 표시를 봅니다. 표시가 있어도 명령은 실패하지 않습니다.

| 명령 | 보여 주는 것 |
| --- | --- |
| `ojak search`, `ojak show` | API 옆의 `[deprecated]`. 검색어와 맞는 정도가 같으면 뒤에 나옵니다 |
| `ojak add`, MCP `add_api` | 방금 선언한 것 가운데 `deprecated`인 API와 필드 |
| `ojak check` | 서비스가 쓰고 있는 `deprecated` API와 필드 |
| `ojak impact` | 방금 `deprecated`로 표시한 자리를 쓰는 서비스(`meaningChanges`) |

없앨 때는 다음 순서를 따릅니다.

1. `ojak users <계약> <API> --fields <필드>`로 쓰는 서비스가 남아 있는지 확인합니다.
2. 스펙에서 지우고 `ojak impact`를 실행합니다. 배포된 서비스가 깨지지 않아도 레지스트리는 이 변경을 거절합니다. 레지스트리의 호환성 규칙은 어느 서비스가 무엇을 쓰는지 모르기 때문입니다. 이때 결과에 다음 단계의 명령이 나옵니다.
3. 플랫폼 담당자가 병합하기 직전에 MR의 브랜치에서 그 명령(`ojak publish --allow-breaking <계약> --reason <이유>`)을 실행합니다. `ojak:impact` 작업을 다시 실행하면 통과하므로 병합할 수 있습니다. 그 사이에 같은 저장소의 다른 MR이 먼저 병합되면 그 파이프라인이 이전 스펙을 다시 등록하므로 이 단계를 다시 합니다.

요청 필드와 쿼리 파라미터는 `ojak add`와 `ojak check`에서 알리지 않습니다. 서비스가 그 값을 보내는지 `ojak.yaml`에 적혀 있지 않기 때문입니다.
