# Ojak

[English](README.md)

Ojak은 서비스 간 API와 이벤트 계약을 관리합니다. 계약에서 연동 코드를 생성하고, 배포된 서비스가 사용한다고 명시한 API와 필드를 기준으로 계약 변경의 영향을 검사합니다.

CLI, 포털, MCP 서버는 같은 카탈로그에서 OpenAPI, AsyncAPI, GraphQL, JSON Schema, Protobuf 계약을 조회합니다. Ojak은 Spring, Go, Rust, Node.js 서비스와 프런트엔드 앱에 필요한 코드를 생성합니다. 생성한 코드를 서비스 저장소에 함께 커밋하면 서비스는 실행 중에 Ojak이나 레지스트리를 조회할 필요가 없습니다.

[1.1.0 변경 이력](CHANGELOG.ko.md)과 [릴리스 절차](docs/releases.ko.md)를 참고하세요. 여러 앱이 코드를 공유한다면 [워크스페이스 설정](platform/docs/generation.ko.md)에서 앱별 경로를 지정할 수 있습니다. 코드에서 계약을 생성하는 팀은 [계약 출처 선언](platform/docs/specifications.ko.md)과 [CI 검증](platform/docs/ci.ko.md)을 함께 설정할 수 있습니다.

## 할 수 있는 일

| 작업 | 명령 |
| --- | --- |
| API나 이벤트를 찾고 계약 확인 | `ojak search`, `ojak show` |
| 사용하는 API와 필드에 맞춰 클라이언트 생성 | `ojak add`, `ojak update` |
| 계약 변경의 영향을 받는 서비스 확인 | `ojak impact` |
| 배포 기록을 기준으로 호환성 검사 | `ojak can-i-deploy` |
| 개발 중인 API를 호출할 모의 서버 주소 확인 | `ojak mock --list` |
| 코딩 에이전트로 카탈로그 조회 | `ojak mcp` |

## 빠른 시작

Linux나 macOS에서 Bash, curl, Node.js 22.23.4 이상, npm, Docker와 Compose v2를 설치합니다. Docker를 시작하고 저장소 루트에서 다음 명령을 실행합니다. 압축을 풀면서 실행 권한이나 `examples/commerce/platform`에서 `../../platform`으로 연결되는 심볼릭 링크가 사라졌다면 첫 번째 명령이 복구합니다.

```sh
bash examples/commerce/tools/prepare-workspace.sh
(cd platform && npm ci && npm link)
platform/local/up.sh examples/commerce
```

스크립트가 Keycloak, Kafka, Apicurio Registry, 섶다리, 까마귀 포털을 시작하고 예시 계약을 등록합니다. 커머스 서비스는 실행하지 않습니다. 처음에는 컨테이너 이미지를 내려받느라 몇 분 걸릴 수 있습니다.

[포털](http://localhost:3100)을 열거나 아래 CLI 명령을 실행합니다. 계정은 `dev`, 비밀번호는 `temp`입니다. 예시 계약은 한국어로 작성했으므로 `배송`으로 검색하면 배송 관련 계약을 찾을 수 있습니다.

```sh
cd examples/commerce
ojak login
ojak status
ojak search 배송
ojak users commerce.order.confirmed.v1
cd ../..
```

이 절차에서는 배포 기록을 만들지 않습니다. 이벤트를 조회하면 `ojak users`는 계약에 선언된 구독자도 표시합니다. `no deployment record`는 선택한 환경에 해당 구독자의 배포 기록이 없다는 뜻입니다.

배포 기록을 만드는 [커머스 예시](docs/commerce-example.ko.md)를 실행하려면 먼저 다음 명령으로 플랫폼을 중지합니다. 볼륨은 유지됩니다.

```sh
docker compose -f platform/local/compose.yml --profile '*' down
```

## 배포 판정 해석

배포된 주문 서비스가 상품 응답의 가격 필드를 사용한다고 명시했다면 이 필드를 삭제할 때 상품 서비스의 배포가 차단될 수 있습니다. `ojak can-i-deploy`가 `NO_COMPARISONS`를 반환하면 비교할 연동이 없다는 뜻입니다. 기본 정책은 이 경우 배포를 허용합니다. 배포 전에 기록을 확인하세요. 자세한 내용은 [배포 판정과 릴리스 정책](docs/compatibility.ko.md)을 참고하세요.

## 저장소 테스트

저장소 루트에서 `bash tools/test-local.sh`를 실행하면 Docker 없이 검사할 수 있습니다. Docker로 서비스를 띄워 CLI와 MCP를 검사하려면 `bash tools/test-integration.sh`를 별도로 실행합니다. [테스트 준비 사항](CONTRIBUTING.ko.md), [GitHub Actions CI](.github/workflows/ci.yml), [Docker 워크플로](.github/workflows/integration.yml)를 참고하세요.

## 서비스에 Ojak 적용하기

[배포 가이드](docs/distribution.ko.md)에서 필요한 CLI, 런타임 패키지, 서버를 확인합니다. OpenAPI 코드 생성에는 Java 11 이상이, Protobuf 이벤트 코드 생성에는 `protoc`가 필요할 수 있습니다. 배포 전에 `platform/policy.yaml`의 예시 주소와 로컬 인증 정보를 모두 교체합니다.

`platform/ci/`의 서비스 템플릿은 GitLab CI용입니다. 로컬 실행기와 모의 GitLab 서버로 테스트했으므로 실제 GitLab 환경에서 검증한 뒤 사용하세요.

## 저장소 안내

- [플랫폼 사용 설명서](platform/README.ko.md)와 [사용 사례](platform/docs/use-cases.ko.md)
- [아키텍처](docs/ARCHITECTURE.ko.md)와 [서비스 17개로 구성한 커머스 예시](docs/commerce-example.ko.md)
- [변경 이력](CHANGELOG.ko.md), [기여 가이드](CONTRIBUTING.ko.md), [보안 문제 신고](SECURITY.ko.md)

## 라이선스

Ojak은 [Apache License 2.0](LICENSE)으로 배포합니다. 저작권 고지는 [NOTICE](NOTICE), 의존성과 이미지 라이선스는 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)에서 확인하세요.
