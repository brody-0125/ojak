# 기여 가이드

[English](CONTRIBUTING.md)

Ojak 구성 요소 간 통신 방식을 바꾸기 전에 [아키텍처](docs/ARCHITECTURE.ko.md)를 확인하세요. 아래 명령은 저장소 루트에서 실행합니다.

## 로컬 검사

Bash, Git, Node.js 22.23.4 이상, npm, Python 3, tar, cmp가 필요합니다. 두 테스트 스크립트는 모두 `bash examples/commerce/tools/prepare-workspace.sh`를 실행해 압축을 풀 때 사라진 실행 권한과 `examples/commerce/platform` 심볼릭 링크를 복구합니다.

```sh
bash tools/test-local.sh
```

스크립트가 CLI, 섶다리, 포털에서 `npm ci`를 실행하고 단위 테스트와 로컬 통합 테스트를 진행합니다. 포털 검사와 빌드, 접근성 검사도 실행합니다. CLI와 TypeScript 런타임 패키지를 임시 폴더에 설치해 검증하고 문서 링크를 확인합니다. Docker 없이 실행할 수 있습니다. CLI 단위 테스트만 실행하려면 `(cd platform && npm ci && npm run test:unit)`을 사용합니다.

## 통합 테스트

먼저 로컬에서 실행 중인 Ojak과 커머스 예시를 중지합니다. Unix 소켓을 사용하는 로컬 Docker 엔진, Compose v2, curl, GNU `timeout` 또는 `gtimeout`이 필요합니다.

```sh
bash tools/test-integration.sh
```

스크립트가 임시 Compose 프로젝트에서 Keycloak, Kafka, Apicurio Registry, 까치, PostgreSQL, 섶다리를 시작합니다. 예시 계약과 배포 기록을 등록하고 호환성을 확인한 뒤 CLI 테스트와 일부 MCP 테스트를 실행합니다. 종료할 때 테스트 프로젝트와 해당 볼륨을 삭제합니다.

[GitHub Actions CI](.github/workflows/ci.yml)는 풀 리퀘스트와 `main` 푸시에서 문서 링크를 확인하고 변경에 영향을 받는 작업을 선택합니다. 런타임을 수정하면 해당 런타임을 쓰는 앱도 검사합니다. 공통 계약이나 분류하지 않은 경로가 바뀌거나 비교할 커밋이 없으면 전체 검사를 실행합니다. 선택 기준을 수정할 때는 `python3 tools/test-ci-scope.py`를 실행합니다. [Docker 워크플로](.github/workflows/integration.yml)는 수동으로 실행하거나 `main`에 푸시한 변경이 경로 필터에 해당할 때 실행합니다.

### 커머스 전체 테스트

[커머스 예시 실행 방법](docs/commerce-example.ko.md)에 따라 빌드 도구를 준비합니다. `examples/commerce/tools/run-local.sh`를 실행하고 `Ready`가 표시되면 다른 터미널에서 `examples/commerce/tools/run-mock.sh`를 실행해 섶다리를 시작합니다. 코드 생성에는 `protoc`도 설치합니다. 두 테스트가 서비스와 데이터를 공유하므로 한 번에 하나씩 실행합니다.

| 대상 | 명령 |
| --- | --- |
| 플랫폼 | `(cd platform && npm test)` |
| 새 데이터베이스에서 실행하는 커머스 시나리오 | `(cd examples/commerce/e2e && npm ci && npm run seed && npm test)` |

추가 검사는 [구성 요소 및 언어 간 테스트](platform/docs/testing.ko.md)와 [패키지 배포](docs/distribution.ko.md)를 참고하세요.

## 규칙

- 계약을 먼저 바꿉니다. `examples/commerce/specs/`의 명세를 고친 뒤 `examples/commerce/`에서 코드를 다시 생성합니다. 게시 전에는 `ojak update <service> --local`을, 게시한 뒤에는 `ojak update <service>`를 실행합니다. `generated/`의 파일은 직접 고치지 않습니다.
- 스펙을 바꾸면 커밋하기 전에 `ojak impact --env prod`로 영향을 확인합니다. GitLab CI 템플릿과 같은 계약 검사는 `examples/commerce/tools/ci.sh`로 실행합니다.
- `storefront-bff`를 뺀 서비스는 `api`, `domain`, `infrastructure`의 헥사고날 구조를 따릅니다. `domain`은 나머지 둘에 의존하지 않으며, 테스트가 이를 확인합니다.
- Kotlin 코드는 Kotlin 코딩 규칙과 `examples/commerce/services/spring/architecture-contract`의 Konsist 규칙을 따릅니다. in port 하나에 public 메서드 하나, adapter 하나에 port 하나를 두고, JPA와 JDBC 대신 jOOQ를 쓰며, in port adapter에 `@Transactional`을 붙이지 않습니다.
- Apicurio, 섶다리, Keycloak, GitLab에 의존하는 코드는 `platform/lib/adapters/`에 둡니다.
- CLI 메시지와 생성 코드의 주석은 영어로 씁니다.
- README, 설정 안내, 사용 사례 문서는 영어로 쓰고 한국어판(`*.ko.md`)을 함께 둡니다. 두 파일을 같은 커밋에서 고칩니다.
- 비밀 값을 커밋하지 않습니다. 저장소에서 `temp`가 들어간 값은 로컬 실행용 예시 값입니다.

## 변경 보내기

1. 새 기능이나 예시의 새 API, 이벤트를 추가할 때는 먼저 이슈를 엽니다.
2. 브랜치를 만들고 풀 리퀘스트 하나에 한 가지 주제만 담습니다.
3. 무엇을 왜 바꾸었는지와 실행한 테스트를 적습니다. 변경 사항이 커머스 시나리오에 영향을 준다면 전체 테스트를 실행합니다.

기여한 내용은 [Apache License 2.0](LICENSE)으로 배포하는 데 동의한 것으로 봅니다.

## 보안 문제 알리기

공개 이슈로 올리지 말고 [보안 문제 알리기](SECURITY.ko.md)를 따라 주세요.
