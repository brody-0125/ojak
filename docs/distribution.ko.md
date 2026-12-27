# Ojak 배포 방법

[English](distribution.md)

공개용 패키지 이름과 이미지 태그, 검증 방법은 [릴리스 절차](releases.ko.md)를 참고하세요.

[커머스 예시](commerce-example.ko.md)는 로컬 런타임 소스를 참조하므로 Ojak 패키지를 게시하지 않고 실행할 수 있습니다. 서비스별로 저장소를 분리한다면 CLI와 각 서비스가 사용하는 런타임 패키지를 배포합니다. 필요한 서버는 사용하려는 기능에 맞춰 선택합니다.

## 도구와 서버

명령은 저장소 루트에서 실행합니다. CLI, 포털, 섶다리의 npm 프로젝트에는 `private: true`가 설정되어 있습니다. 소스 코드를 공개해도 이 패키지들이 npm에 자동으로 등록되지는 않습니다.

| 구성 요소 | 빌드 도구와 산출물 | 배포 및 실행 방법 |
| --- | --- | --- |
| CLI 및 MCP, `platform/` | Node.js 22.23.4 이상과 npm이 필요합니다. `(cd platform && npm ci && npm pack)`으로 `@ojak/cli` 압축 파일을 만듭니다. | 아티팩트 저장소에서 압축 파일을 공유하고 npm으로 설치합니다. 같은 실행 파일로 로컬에서는 `ojak mcp`를, 서버에서는 `ojak mcp --http`를 실행합니다. |
| 포털 까마귀, `platform/portal/` | npm과 Astro로 서버를 빌드합니다. [Dockerfile](../platform/portal/Dockerfile)의 빌드 컨텍스트는 `platform/`입니다. | 컨테이너 레지스트리로 이미지를 배포합니다. 포털 서버는 계약 레지스트리에서 데이터를 읽고 요청을 받을 때 페이지를 만듭니다. |
| 인증 프록시 까치, `platform/kkachi/` | Go 1.27.5 이상과 Go 모듈을 사용합니다. 이 폴더의 [Dockerfile](../platform/kkachi/Dockerfile)이 실행 파일을 빌드합니다. | 인증이 필요한 서비스와 함께 이미지를 배포합니다. 인스턴스마다 Keycloak과 요청을 전달할 서버의 주소를 설정합니다. |
| 모의 서버 섶다리, `platform/seopdari/` | 이 폴더를 빌드 컨텍스트로 지정합니다. [Dockerfile](../platform/seopdari/Dockerfile)이 Node.js와 npm을 사용해 이미지를 만듭니다. | PostgreSQL과 Keycloak을 연결합니다. 이벤트 발행과 이벤트 계약 테스트에는 Kafka도 필요합니다. |

다음 명령은 [개발용 배포 명세](../platform/auth/kustomization.yaml)에 맞춰 로컬 이미지를 빌드합니다. 운영 환경에서는 소유한 컨테이너 레지스트리 주소와 릴리스 태그로 변경합니다.

```sh
docker build -f platform/portal/Dockerfile -t commerce/kkamagwi:dev platform
docker build -t commerce/kkachi:dev platform/kkachi
docker build -t commerce/seopdari:dev platform/seopdari
```

## 생성 코드에 필요한 패키지

표의 패키지 이름은 [policy.yaml](../platform/policy.yaml)에 있는 예시입니다. `gitlab.example.com`과 `registry.example.com`은 실제 배포 주소가 아닙니다. 직접 관리하는 패키지 이름과 저장소 주소로 변경합니다. 의존성을 설치하기 전에 각 소비 서비스가 지정한 저장소에서 패키지를 받도록 설정합니다.

| 런타임 | 빌드 도구와 패키지 | 소비 서비스에서 가져오는 방법 |
| --- | --- | --- |
| TypeScript, `runtime/node` | `platform/`에서 `npm ci`를 실행한 뒤 저장소 루트에서 `node platform/runtime/pack.mjs`를 실행합니다. JavaScript와 타입 선언을 담은 `@commerce/gateway` 압축 파일이 생성됩니다. | npm scope에 지정한 레지스트리에서 받습니다. 소스 패키지는 npm에 직접 게시할 수 없으므로 생성된 압축 파일을 게시합니다. |
| Kotlin 및 Java, `runtime/java` | Gradle 8, JDK 21, Maven Publish로 `commerce:gateway` JAR과 메타데이터를 만듭니다. | `MAVEN_PUBLISH_URL`에 지정한 Maven 저장소에서 Gradle이나 Maven으로 받습니다. 로컬 검증은 `platform/runtime/java`에서 `gradle publishToMavenLocal`을 실행합니다. |
| Go, `runtime/go` | Go 1.27.5 이상을 사용합니다. `go.mod`, `runtime.go.package`, 소비 서비스의 import에 같은 모듈 경로를 지정합니다. | Go 모듈은 버전 `1.0.0`을 저장소 태그 `platform/runtime/go/v1.0.0`에서 찾습니다. 비공개 Git 저장소라면 인증 정보와 `GOPRIVATE`를 설정합니다. |
| Rust, `runtime/rust` 및 `runtime/rust-http` | Cargo로 Kafka용 `gateway`와 HTTP용 `gateway_http`를 빌드합니다. | 생성 코드의 Git 의존성은 Go와 같은 태그 형식을 사용합니다. Cargo 레지스트리를 쓰려면 `runtime.rust.git`을 `runtime.rust.registry`로 바꾸고 Cargo 설정을 추가한 뒤 두 crate를 각각 게시합니다. |

OpenAPI Generator를 실행하려면 Java 11 이상이 필요합니다. 처음 내려받을 때 Maven Central에 연결합니다. Protobuf 이벤트에는 `protoc`가 필요하며, Go 코드 생성 시 Go 도구로 `protoc-gen-go`를 설치합니다. 생성한 코드는 소비 서비스 저장소에 커밋합니다. 서비스 실행 중에는 계약을 조회하기 위해 Ojak이나 Apicurio를 호출하지 않습니다.

## 실행 인프라와 릴리스 검증

[로컬 환경](../platform/local/compose.yml)은 Keycloak으로 로그인하고 PostgreSQL을 연결한 Apicurio Registry에 계약과 배포 기록을 저장합니다. Kafka는 이벤트 전송에, Tempo는 `ojak usage`에 사용합니다. npm 패키지, JAR, 컨테이너 이미지는 계약 레지스트리와 별도의 저장소에서 배포합니다. [언어 간 호환성 검증 프로그램](../platform/interop)과 커머스 예시는 테스트에 사용합니다.

1. 예시 서버 주소, 패키지 식별자, 프로젝트 매핑, CI 이미지와 개발용 인증 정보를 교체합니다. 패키지 명세와 `policy.yaml`의 버전을 대조합니다. 새 프로젝트에 CLI 압축 파일을 설치한 뒤 클라이언트를 생성해 테스트합니다.
2. [GitHub Actions](../.github/workflows/ci.yml)는 검증 작업을 실행합니다. [GitLab 런타임 템플릿](../platform/ci/runtime.yml)을 GitLab CI에 포함하고 지정된 형식의 Go 모듈 태그를 푸시하면 npm과 Maven 게시 작업이 실행됩니다. GitHub에 태그만 푸시하면 이 작업은 실행되지 않습니다.
3. [GitLab 포털 템플릿](../platform/ci/portal.yml)은 Linux AMD64 이미지를 만듭니다. 배포용 이미지와 스크립트는 직접 지정합니다. 서비스 CI에는 `ojak`을 설치한 이미지를 제공합니다. 까치와 섶다리는 이미지 빌드 작업을 별도로 구성합니다. 운영에 적용하기 전에 사용하는 GitLab 환경에서 템플릿을 검증합니다.
