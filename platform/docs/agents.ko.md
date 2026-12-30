# MCP 및 프런트엔드 연동

[사용 설명](../README.ko.md) / [English](agents.md)

## 코딩 에이전트와 MCP

`ojak`에는 MCP 서버가 들어 있습니다. 에이전트는 Ojak MCP 하나로 계약을 찾고, 영향을 확인하고, 모의 서버를 호출합니다. Apicurio의 MCP는 따로 연결하지 않습니다.

| 도구 | 하는 일 | 로컬 | 공용 |
| --- | --- | --- | --- |
| `search_contracts` | API와 이벤트 찾기 | 제공 | 제공 |
| `get_contract` | 스펙 전체나 API 하나 읽기 | 제공 | 제공 |
| `find_users` | 계약을 쓰는 서비스와 필드 찾기 | 제공 | 제공 |
| `compare_versions` | 두 버전 비교 | 제공 | 제공 |
| `check_draft` | 초안(새 계약 포함)을 등록 규칙과 `ojak lint` 규칙으로 검사 | 제공 | 제공 |
| `list_proposals` | 제안 목록 보기 | 제공 | 제공 |
| `call_mock` | 모의 서버 호출(제안 포함). `status`로 오류 응답을 골라 받음 | 제공 | 제공 |
| `check_impact` | 작업 폴더에서 바꾼 계약의 영향 확인 | 제공 | |
| `can_i_deploy` | 배포해도 되는지 확인 | 제공 | |
| `add_api` | `ojak.yaml`에 API를 더하고 코드 생성 | 제공 | |
| `update_api` | 서비스의 코드 다시 생성(제안 포함) | 제공 | |

`call_mock`에서 파라미터 이름이 서로 다르면 `{"orderId":"o-1"}`처럼 `params`에 이름과 문자열 값을 바로 적습니다. 같은 이름이 여러 위치에 정의되어 있다면 `path`, `query`, `header`별로 값을 구분합니다. 예를 들어 `GET /items/{id}`에 경로와 쿼리 값을 따로 전달할 수 있습니다.

```json
{"path":{"id":"item-1"},"query":{"id":"filter-2"}}
```

위 객체는 도구 입력 전체가 아니라 `params`의 값입니다. 전달하지 않을 선택 파라미터는 생략합니다. 이름만 적는 방식과 위치별로 묶는 방식을 함께 사용하지 않습니다. 모호한 이름이나 필수 값 누락은 모의 서버를 호출하기 전에 알려 줍니다. 모의 서버는 파라미터 값으로 데이터를 조회하지 않고 스펙의 응답 예시를 반환합니다.

요청 본문 검사는 OpenAPI 3.0의 스키마 규칙과 OpenAPI 3.1 기본 방언(JSON Schema 2020-12)에서 지원하는 조건을 적용합니다. 튜플의 위치별 조건과 불리언 스키마도 검사합니다. 개발용 검사로, 지원하지 않는 방언이나 컴파일할 수 없는 스키마는 검사하지 않으며 정규 표현식 패턴은 제외합니다.

개발자의 컴퓨터에서는 에이전트가 `ojak mcp`를 실행합니다. `ojak init`이 아래 설정을 만듭니다. 이미 설정 파일이 있으면 고치지 않고 알려 줍니다.

```json
{ "mcpServers": { "ojak": { "command": "ojak", "args": ["mcp"] } } }
```

```toml
[mcp_servers.ojak]
command = "ojak"
args = ["mcp"]
default_tools_approval_mode = "writes"
```

저장소가 없는 공용 에이전트는 `http://localhost:8770/mcp`로 연결합니다. 아래 명령으로 공용 서버를 실행합니다. `platform/`에서 `npm install`을 먼저 실행해야 합니다.

```sh
docker compose -f docker-compose.infra.yml --profile mock --profile mcp up -d
```

- 공용 서버도 인증 프록시 까치 뒤에 있습니다. 에이전트는 Keycloak에서 받은 토큰을 보내야 하고, 공용 서버는 읽기 전용 계정 `ojak-mcp`로 레지스트리를 읽습니다.
- 에이전트가 토큰을 자동으로 받는 MCP의 OAuth 절차는 만들지 않았습니다. 에이전트를 실행하는 쪽에서 토큰을 받아 헤더에 넣어야 합니다.
- `check_draft`는 200,000자까지 받습니다. 공용 서버는 초안을 별도 스레드에서 검사하므로 검사하는 동안에도 다른 요청에 답합니다. 검사 하나는 20초와 메모리 256 MB로 제한하고, 한 번에 사용자마다 1개, 서버 전체에서 2개까지 실행합니다. 값은 `lib/draft-worker.js`에 있고, 컨테이너의 메모리 상한은 1 GB입니다.
- 공용 서버는 도구를 호출할 때마다 사용자, 도구 이름, 계약 ID, 성공 여부, 걸린 시간을 표준 출력에 JSON 한 줄로 남깁니다. 검색어와 초안의 내용은 남기지 않습니다. 사용자 이름은 까치가 토큰에서 읽어 `X-Ojak-User` 헤더로 전달하고, 클라이언트가 보낸 같은 이름의 헤더는 지웁니다.
- 공용 서버의 쿠버네티스 설정은 만들지 않았습니다. compose에서만 확인했습니다.
- 도구에 없는 인자를 보내면 무시하지 않고 거절하며, 쓸 수 있는 인자를 알려 줍니다.
- 오류 결과의 `_meta`에는 `ojak/code`와 `ojak/retryable`이 있습니다. 코드는 `INVALID_INPUT`, `NOT_FOUND`, `AUTH_REQUIRED`, `FORBIDDEN`, `CONFLICT`, `BUSY`, `UPSTREAM_UNAVAILABLE`, `UPSTREAM_ERROR`, `INTERNAL` 가운데 하나입니다. 공용 서버가 다른 초안을 검사하고 있으면 `check_draft`는 `BUSY`와 함께 기다릴 시간(초)을 `ojak/retryAfterSeconds`로 알립니다. 공용 서버는 예상하지 못한 오류의 내용을 보내지 않습니다. 제품이 보낸 오류 원문은 서버 기록에만 남으며, 명령에서 보려면 `OJAK_DEBUG=1`을 설정합니다. 입력 스키마에 맞지 않는 인자는 도구를 실행하기 전에 MCP SDK가 거절하므로, 이 결과에는 `ojak/code`가 없습니다.
- `search_contracts`는 모든 단어가 들어 있는 계약이 없으면 일부 단어만 맞는 계약을 돌려주고 `partial: true`를 붙입니다.
- 도구의 동작은 MCP 클라이언트 라이브러리로 테스트했습니다. Claude Code 2.1.358에서는 `claude mcp list`로 연결되는 것까지만 확인했고, Codex에는 연결해 보지 않았습니다.

## 프론트 앱의 API 코드

`frontend/`는 앱마다 방식이 다른 모노레포 예시입니다. 앱의 `ojak.yaml`에 있는 `client`로 방식을 정합니다.

| `client` | 만드는 것 | 예시 |
| --- | --- | --- |
| `react-query` | TanStack Query 훅과 fetch 함수 | `frontend/apps/web` |
| `fetch` | fetch 함수만 | `frontend/apps/web-tracking` |

- `client`를 적은 프로젝트의 코드는 OpenAPI Generator 대신 orval로 만듭니다. `ojak add`, `ojak update`, `ojak check`, `ojak impact`는 서버 프로젝트에서와 같은 방법으로 씁니다.
- 주소, 로그인 토큰, 시간 제한, 오류 처리는 프로젝트가 소유한 `http.ts`에서 정합니다. 예시의 두 앱은 `frontend/packages/http`를 함께 씁니다.
- 서비스 키가 필요한 내부 API를 선택하면 `ojak add`가 거절합니다. 브라우저에는 서비스 키를 둘 수 없기 때문입니다.
- GraphQL 호출 코드는 만들지 않습니다. `ojak check`는 쿼리 파일이 스키마에 맞는지 확인하고, `ojak impact`는 스키마 변경이 쿼리에 주는 영향을 확인합니다. `ojak.yaml`의 `graphql` 경로에 맞는 파일이 없으면 `ojak check`가 실패합니다. 여러 쿼리가 함께 쓰는 fragment는 별도 파일에 적어도 됩니다. 코드 생성기를 따로 쓴다면 `ojak pull display-graphql schema.graphql`로 스키마를 저장하세요. 배포한 쿼리에서 어떤 필드를 고른 서비스는 `ojak users display-graphql page --fields 'sections[].heading'`으로 찾습니다.
- 스펙의 필수 헤더(`Idempotency-Key` 등)는 함수 인자로 받습니다. 빠뜨리면 타입 검사에서 실패합니다.

테스트는 `cd frontend && npm install && npm run check && npm test`로 합니다.
