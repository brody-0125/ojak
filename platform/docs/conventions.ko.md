# 인터페이스 규약

[English](conventions.md)

명령과 MCP 도구, 두 곳이 돌려주는 JSON에 적용하는 규칙입니다. `test/conventions.test.js`가 이 규칙을 확인합니다. 명령, 옵션, 도구를 추가하기 전에 읽습니다.

## 명령

- 읽는 명령과 쓰는 명령을 나눕니다. 정보만 보여 주는 flag는 `ojak mock --list`처럼 도움말에 그렇다고 적습니다.
- 결과는 표준 출력에, 오류와 결과가 아닌 안내는 표준 오류에 씁니다.
- 없는 옵션, 두 번 적은 옵션, 남는 인자가 있으면 아무것도 하지 않고 멈춥니다.
- 프로젝트 폴더 안에서는 `--service`와 `[service]` 인자의 기본값이 그 폴더의 서비스입니다.

| 종료 코드 | 뜻 |
| --- | --- |
| 0 | 성공 |
| 1 | 확인을 마쳤고 문제를 찾음 |
| 2 | 잘못된 입력, 로그인하지 않음, 연결 실패로 명령을 실행하지 못함 |
| 75 | 기본 브랜치에 더 새로운 커밋이 있어 건너뜀 |

## 옵션과 인자의 이름

같은 이름은 모든 명령과 도구에서 같은 뜻으로 씁니다.

| 이름 | 뜻 | 쓰는 곳 |
| --- | --- | --- |
| `<contract>`, `id` | 계약. 명령은 `order-openapi` 대신 `order-api`도 받음 | 명령, MCP |
| `<operationId>`, `operation`, `operations` | 계약에 든 API | 명령, MCP |
| `service` | 작업할 서비스. 코드를 생성할 때는 내 서비스, 배포를 확인할 때는 배포할 서비스 | 명령, MCP |
| `caller` | 다른 서비스의 계약을 쓰는 서비스 | 명령, MCP |
| `owner` | 계약을 제공하는 서비스 | 명령, MCP |
| `env` | 배포 환경. 읽는 명령의 기본값은 `prod`이고, 배포를 기록하거나 판정하는 명령에는 꼭 적음 | 명령, MCP |
| `version`, `from`, `to` | 레지스트리에 등록된 계약의 버전 | 명령, MCP |
| `revision` | 배포한 코드의 버전. 커밋 등 | 명령 |
| `proposal` | 아직 병합하지 않은 제안의 이름 | 명령, MCP |
| `status` | 모의 서버에서 받을 응답의 HTTP 상태 코드 | MCP |
| `fields` | 응답이나 이벤트의 필드. `skus[].price` 등 | 명령, MCP |
| `local` | 레지스트리 대신 이 저장소의 스펙을 읽음 | 명령 |

- 목록은 명령에서 쉼표로 나누고 MCP에서 배열로 적습니다.
- 옵션 이름은 소문자와 하이픈으로, JSON의 이름은 camelCase로 적습니다. MCP 도구의 이름은 동사로 시작하는 snake_case입니다. `can_i_deploy`만 명령의 이름을 따릅니다.

## JSON

`--json`은 MCP 도구와 같은 객체를 출력합니다. `--json`을 적으면 표준 출력에 다른 글을 쓰지 않고, 종료 코드는 바뀌지 않습니다.

| 명령 | MCP 도구 |
| --- | --- |
| `ojak search --json` | `search_contracts` |
| `ojak show --json` | `get_contract` |
| `ojak users --json` | `find_users` |
| `ojak diff --json` | `compare_versions` |
| `ojak impact --json` | `check_impact`, `check_draft` |
| `ojak can-i-deploy --json` | `can_i_deploy` |
| `ojak proposals --json` | `list_proposals` |
| `ojak lint --json`, `ojak status --json`, `ojak show --versions --json` | 없음 |

GraphQL 계약 및 소비자 조회(`ojak show`, `get_contract`, `ojak users`, `find_users`)에서 루트 필드명이 중복되면 `Query.status`, `Mutation.status`처럼 스키마에 선언한 루트 타입명과 필드명을 `RootType.field` 형식으로 적습니다. 중복되지 않는 필드명은 기존처럼 사용할 수 있습니다.

- `safe`는 차단 사유를 찾지 못했을 때 `true`입니다. `can_i_deploy`에서는 `verdict`로 판정 결과를, `allowed`로 환경 정책에 따른 배포 허용 여부를 확인합니다.
- `problems`는 달라진 곳의 목록이고, 항목마다 `path`, `message`, `level`이 있습니다. `level`이 `block`이면 `safe`가 `false`가 되고, `warn`은 `safe`를 바꾸지 않습니다.
- `ojak impact --json`에서 계약의 `problems`는 등록된 버전으로 만든 코드가 호환성을 깨뜨리는 변경입니다. 그 자리를 쓰는 서비스가 없을 수 있으므로 `safe`를 바꾸지 않습니다. 배포되지 않은 서비스의 `problemsWhenDeployed`는 그 서비스를 배포하기 전에 코드에서 고쳐야 하는 곳입니다. GraphQL은 계약 전체의 변경 목록 대신 로컬 소비자가 사용하는 각 쿼리를 등록된 스키마 및 변경 스키마와 비교합니다.
- `registryViolations`, `ruleViolations`, `violations`는 어긴 규칙의 목록입니다.
- `notes`는 다음에 할 일의 목록이고, 한 항목에 한 가지를 적습니다.
- `next`는 API 하나를 쓰기 시작하는 방법입니다.
- 해당하지 않는 필드는 `null`로 적지 않고 뺍니다.
- 계약은 `id`, 서비스는 `service`, 계약을 제공하는 서비스는 `owner`로 적습니다.

## 오류

오류 문구는 무엇이 틀렸는지, 어디인지, 무엇을 할지의 순서로 적습니다. 파일 안의 위치는 `파일:줄`로 적습니다. 이름을 찾지 못하면 가까운 이름을 제안합니다.

MCP의 오류 결과는 `_meta`의 `ojak/code`에 오류 코드를, `ojak/retryable`에 다시 시도할 수 있는지를 담습니다. `BUSY`에는 다시 보내기 전에 기다릴 시간(초)을 `ojak/retryAfterSeconds`에 함께 담습니다.

| 코드 | 뜻 | 다시 시도 |
| --- | --- | --- |
| `INVALID_INPUT` | 인자, 스펙, 설정이 틀림 | 불가 |
| `NOT_FOUND` | 계약, API, 서비스, 버전, 환경이 없음 | 불가 |
| `AUTH_REQUIRED` | 로그인하지 않았거나 로그인이 만료됨 | 불가 |
| `FORBIDDEN` | 계정에 권한이 없음 | 불가 |
| `CONFLICT` | 같은 것을 다른 사람이 먼저 바꿨거나, 확인한 계획이 지금과 다름 | 불가 |
| `BUSY` | 앞서 받은 요청을 처리하고 있음 | 가능 |
| `UPSTREAM_UNAVAILABLE` | 레지스트리, Keycloak, 모의 서버에 연결하지 못함 | 가능 |
| `UPSTREAM_ERROR` | 레지스트리, Keycloak, 모의 서버가 오류로 답함 | 상태 코드가 5xx일 때 가능 |
| `INTERNAL` | `ojak`의 결함 | 불가 |
