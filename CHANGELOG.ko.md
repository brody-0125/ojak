# 변경 이력

[English](CHANGELOG.md)

[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) 형식으로 변경 사항을 기록하고 [Semantic Versioning](https://semver.org/)에 따라 버전을 정합니다.

## [Unreleased]

### 추가

- 요청 호환성 검사에서 지원하지 않는 JSON Schema 조건이 바뀌면 직접 확인하도록 경고합니다. 기본 배포 정책은 유지합니다.

### 수정

- 길이 상한이 있는 튜플 요청에서 `allOf`의 동일한 기본 타입 조건은 순서만 바뀌었을 때 호환성 위반으로 판단하지 않습니다.
- 요청 호환성 검사에서 이전 요청의 최대 배열 길이를 넘는 튜플 위치를 비교하지 않습니다. 실제로 존재할 수 있는 항목과 더 엄격해진 길이 제한은 계속 비교합니다.
- OpenAPI 3.1 요청 호환성 검사에서 스키마 참조 옆에 선언한 지원 범위, 필수 필드, 속성 조건을 함께 비교합니다. 재귀 참조에서도 적용하며, 지원하지 않는 조건은 직접 확인하도록 안내합니다.
- 요청 호환성 검사에서 지원하는 유한 enum과 실제 검증 반례를 바탕으로 `oneOf`와 `anyOf`를 구분합니다. 배타성을 입증하지 못하면 추가 확인이 필요한 조건으로 안내할 수 있습니다.
- 배포 검사에서 정수 요청의 소수 경계를 실제 허용되는 정수 범위로 비교합니다. 실수 요청은 경계의 포함 여부를 그대로 비교합니다.

## [1.0.0] - 2026-12-27

### 추가

- [릴리스 절차](docs/releases.ko.md)에 npm 패키지 두 개, Rust 크레이트 두 개, Go와 JVM 런타임, GHCR 이미지 세 개를 검증하고 발행하는 방법을 정리했습니다.
- CLI와 MCP의 배포 검사 결과에 `verdict`와 `allowed`를 추가했습니다. [판정 기준](docs/compatibility.ko.md)을 참고하세요.
- `bash tools/test-local.sh`로 Docker 없이 CLI, MCP, 섶다리, 포털과 패키지를 검사합니다. Docker 통합 테스트는 `bash tools/test-integration.sh`로 실행합니다.
- [배포 가이드](docs/distribution.ko.md)에 빌드 도구, 패키지 형식, 필요한 서비스를 정리했습니다.

### 변경

- 커머스 예시를 `examples/commerce/`로 옮겼습니다. 예시 명령은 이 폴더에서 실행합니다.
- 저장소의 비공개 npm 패키지 명세에서 패키지 이름을 `@ojak/cli`와 `@ojak/portal`로 변경했습니다. 실행 명령은 `ojak`을 유지합니다. Node.js 22.23.4 이상이 필요합니다.
- 모의 서버 섶다리를 `platform/seopdari/`로 옮겼습니다. 기존 `MOCK_SERVER_URL`과 `ojak mock`은 그대로 사용할 수 있습니다.
- 플랫폼 설명서를 설치, 배포, 코드 생성, 운영 등 주제별로 나눴습니다.

### 수정

- CLI 압축 파일에 별도 배포하는 TypeScript 런타임이 중복으로 들어가던 문제를 수정했습니다.
- 비교 대상이 없을 때 CLI가 호환성을 확인한 것처럼 안내하던 문제를 수정했습니다.
- 아키텍처 테스트가 `example-client`처럼 하이픈을 포함한 어댑터 이름도 검사합니다.
- 배포 검사에서 형식이 잘못된 기록을 거부합니다. CLI는 배포 기록을 저장하기 전에 빈 리비전을 거부합니다.
- 압축을 풀 때 사라진 작업 공간의 심볼릭 링크와 실행 권한을 `bash examples/commerce/tools/prepare-workspace.sh`로 복구할 수 있습니다.
