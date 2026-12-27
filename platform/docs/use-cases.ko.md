# 사용 사례

[English](use-cases.md)

## 처음 설정할 때

| 사용 사례 | 사용 방법 | 결과 |
| --- | --- | --- |
| 개발자 컴퓨터 설정 | `ojak login`, `ojak init` | 설정 파일, 에이전트 규칙, 커밋 전 검사가 생깁니다 |
| Spring, Go, Rust, Node 서비스 설정 | `ojak init`, `ojak add` | 언어마다 같은 명령으로 호출 코드를 생성합니다 |
| React 앱 설정 | `ojak init`, `ojak add` | orval로 React Query 훅이나 fetch 함수를 생성합니다 |
| GitLab CI에서 계약 검사 | 공통 템플릿을 `.gitlab-ci.yml`에 추가 | 다른 서비스를 깨뜨리는 MR이 실패합니다 |

## 연동할 때

| 사용 사례 | 사용 방법 | 결과 |
| --- | --- | --- |
| 직접 쓴 호출 코드를 생성 코드로 바꾸기 | 코드에 적힌 주소로 `ojak search "POST /skus/batch-get"`, `ojak add` | 그 주소의 API를 찾아 호출 코드를 만듭니다. 이미 있는 CI, MCP 설정과 커밋 훅은 바꾸지 않고 추가할 줄을 알려 줍니다 |
| 다른 서비스의 API를 찾아 호출 | `ojak search`, `ojak add` | 선택한 API의 호출 코드와 타입이 생깁니다 |
| 승인이 필요한 API 사용 | 제공 서비스의 스펙에 호출할 서비스를 추가하는 MR | MR이 병합되기 전에는 코드를 생성하지 않습니다 |
| 이벤트 토픽 신청과 구독 | `ojak request`, `ojak lint`, `ojak topics` | 스펙에서 토픽 설정과 서비스별 권한을 만듭니다 |
| 상대 서비스 없이 개발 | `ojak mock --list`, `ojak contract-test` | 스펙 예시로 응답하는 모의 서버의 주소를 확인해 호출하고 실제 서비스를 계약 테스트합니다 |
| 병합하기 전에 고친 스펙과 구현을 함께 테스트 | `ojak contract-test --local` | 이 저장소의 스펙으로 실행 중인 서비스를 테스트합니다. 모의 서버가 필요 없습니다 |
| 발행 서비스 없이 이벤트 수신 코드 테스트 | `ojak send-event` | 계약의 예시로 만든 이벤트를 이 컴퓨터의 Kafka로 보내 수신 코드를 실행합니다 |
| 새 명세를 제안하고 동시에 개발 | `ojak propose`, `ojak add --proposal` | 합의와 구현이 끝나기 전에는 배포를 막습니다 |
| 쓰는 필드와 시간 제한 선언 | `ojak.yaml`, `ojak update` | 적은 필드만 생성 코드에 들어갑니다 |

### 브라우저 코드에서 모의 서버 호출

브라우저 코드는 모의 서버를 직접 부르지 않고 개발 서버의 프록시를 거칩니다. 직접 부르면 CORS로 막힙니다. React 앱에서는 `src/api/http.ts`의 `settings.baseUrl`을 `/api`로 정하고, `ojak mock --list`가 알려 준 모의 서버 주소를 `API_URL`에 넣어 개발 서버를 띄웁니다.

```js
// vite.config.js
export default {
  server: { proxy: { '/api': { target: process.env.API_URL, changeOrigin: true, rewrite: (path) => path.replace(/^\/api/, '') } } },
};
```

브라우저 출처를 더 허용할지는 `platform/auth`의 `origins`를 관리하는 담당자가 결정합니다.

## 바꿀 때

| 사용 사례 | 사용 방법 | 결과 |
| --- | --- | --- |
| 배포 전 호환성 확인 | `ojak impact`, `ojak can-i-deploy` | 영향을 받는 서비스와 배포 순서를 확인합니다. 기본 정책은 운영 환경에서만 비호환 변경을 차단합니다. |
| 이름은 같고 타입만 바뀐 변경 확인 | `ojak impact` | REST, 이벤트, GraphQL의 이전 타입과 이후 타입을 표시합니다 |
| 타입은 그대로이고 설명이나 기본값이 바뀐 변경 확인 | `ojak impact` | 바뀐 곳과 그 필드를 쓰는 서비스를 알려 줍니다. 배포는 막지 않습니다 |
| 기능에 필요한 API 찾기 | `ojak search --any`, `ojak show --caller` | 후보를 비교하고 다음에 할 명령을 알려 줍니다 |
| 읽지 못하는 이벤트와 개인정보 노출 방지 | `ojak lint` | 지원하지 않는 압축, 등급 없는 개인정보 필드, 긴 보관 기간을 찾습니다 |
| 코딩 에이전트가 스펙을 변경 | `AGENTS.md`, `ojak mcp` | 커밋하기 전에 영향받는 서비스를 확인하도록 안내합니다 |
| 제안 MR의 승인 확인 | CI의 `ojak:approval` 작업 | 제공 서비스와 사용 서비스 담당자가 1명씩 승인해야 합니다 |
| 이전 버전을 안전하게 제거 | `ojak users`, `ojak can-i-deploy`, `ojak retire` | 쓰는 서비스나 앱이 남아 있으면 배포를 막습니다 |
| 서비스 없애기 | `ojak users`, `ojak impact`, CI의 `ojak:publish`와 `ojak:retire` 작업 | 쓰는 서비스가 있으면 막고, 없으면 검색과 포털에서 뺍니다 |
| 서버 코드에서 스펙 생성 | springdoc이나 utoipa로 생성한 뒤 `ojak impact` | 커밋한 스펙이 코드와 다르면 단위 테스트가 실패합니다 |

## 운영할 때

| 사용 사례 | 사용 방법 | 결과 |
| --- | --- | --- |
| 선언하지 않은 사용 찾기 | `ojak usage` | 실제 호출 기록과 선언을 비교합니다 |
| 실제 메시지와 계약 비교 | `ojak data-contracts check` | 계약과 다른 값과 표시하지 않은 개인정보를 찾습니다 |
| 공용 에이전트에 계약 제공 | 공용 ojak MCP 서버 | 읽기 도구만 제공합니다 |

## 찾지 못하는 것

- 구조, 타입, 설명, 예시, 기본값이 모두 그대로이고 동작의 뜻만 바뀐 필드는 찾지 못합니다. 리뷰에서 확인합니다.
- 배포 기록에 없는 소비 서비스는 영향 분석에 포함되지 않습니다. 소비 서비스에 필요한 제공 서비스의 배포 기록이 없으면 차단 사유로 표시합니다.
