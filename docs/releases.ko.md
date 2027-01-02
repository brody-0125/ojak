# Ojak 릴리스 절차

[English](releases.md)

커머스 예시와 GitLab 비공개 패키지 설정은 [배포 가이드](distribution.ko.md)를 참고하세요. 릴리스 후보인 `v1.1.0`을 기준으로 릴리스 절차를 설명합니다. 설치 방법을 안내하기 전에 각 레지스트리에서 해당 버전의 패키지와 이미지를 받을 수 있는지 확인하세요.

## 공개 패키지와 이미지 이름

| 구성 요소 | 발행할 이름과 버전 | 소비 서비스에서 사용하는 방법 |
| --- | --- | --- |
| CLI와 MCP | `@ojak/cli@1.1.0` | npm으로 설치하고 `ojak`을 실행합니다. |
| TypeScript | `@ojak/runtime@1.1.0` | HTTP에는 루트 모듈을, Kafka에는 `@ojak/runtime/kafka`를 사용합니다. |
| Java와 Kotlin | `com.github.brody-0125:ojak:v1.1.0` | Maven 저장소에 `https://jitpack.io`를 추가합니다. [JitPack](../jitpack.yml)이 JDK 21로 JVM 런타임을 빌드합니다. |
| Go | `github.com/brody-0125/ojak/platform/runtime/go@v1.1.0` | Git 태그 `platform/runtime/go/v1.1.0`을 사용합니다. 소스에서 쓰는 패키지 이름은 `gateway`입니다. |
| Rust | `ojak_kafka`, `ojak_http` | crates.io에서 `1.1.0` 버전을 받습니다. |
| Linux 컨테이너 이미지 | `ghcr.io/brody-0125/ojak-kkachi`, `ghcr.io/brody-0125/ojak-kkamagwi`, `ghcr.io/brody-0125/ojak-seopdari` | 태그 `v1.1.0`으로 릴리스를 식별합니다. 실제 배포에는 워크플로 요약에 표시된 이미지별 다이제스트를 지정합니다. |

npm 빌드 단계에서 공개 런타임 패키지 정보를 발행용 CLI에 반영합니다. 소스의 발행 제한은 유지합니다. 커머스 예시와 저장소에 커밋한 생성 코드를 검증할 때는 소스에서 설치한 CLI를 사용하세요.

## 발행 후보 검증

풀 리퀘스트와 `main` 푸시에서 [Packages](../.github/workflows/packages.yml)는 버전을 확인하고 변경에 영향을 받는 패키지를 검사합니다. 수동으로 실행하면 변경 범위와 관계없이 모든 패키지를 검사합니다. 배포 후보 파일은 수동 실행에서만 업로드합니다. 이미지 빌드에 쓰는 파일이 바뀌면 [Images](../.github/workflows/images.yml)도 실행됩니다. 두 이벤트에서는 검증만 수행합니다. 아래 명령은 저장소 루트에서 각각 실행할 수 있습니다. Bash, Python 3.11 이상, `.nvmrc`에 지정한 Node.js, npm, JDK 21, `platform/runtime/go/go.mod`에 지정한 Go, Rust 안정 버전과 Cargo, C 컴파일러, CMake, Make, Perl, BuildKit을 지원하는 Docker가 필요합니다.

```sh
npm --prefix platform ci
node platform/release/npm.mjs
bash tools/test-npm-packages.sh
bash tools/test-jvm-package.sh
python3 tools/package-runtimes.py check 1.1.0
python3 tools/package-runtimes.py go 1.1.0
python3 tools/package-runtimes.py rust 1.1.0 --out release/rust
bash tools/test-images.sh
```

`release/npm`의 압축 파일 두 개와 `release/rust`의 크레이트 두 개를 확인하세요. JVM 검사는 임시 Maven 저장소에 게시한 POM을 별도 프로젝트에서 읽어 의존성을 확인합니다. Go 검사는 모듈을 별도 폴더에 복사해 테스트한 다음 소비 서비스 네 개를 검사합니다. 이미지 검사는 격리된 Docker 네트워크에서 세 서버를 실행하고 상태 확인 요청의 응답을 검사한 뒤 테스트 컨테이너를 정리합니다.

## 릴리스 준비

1. 패키지 명세, 런타임 정책, 크레이트 잠금 파일과 문서의 버전을 맞춥니다. npm의 `@ojak` 스코프와 크레이트 이름 두 개를 사용할 권한이 있는지 확인합니다.
2. GitHub에 `release` 환경을 만들고 배포 브랜치를 `main`으로 제한합니다. 별도 승인이 필요하면 필수 검토자를 지정합니다. 이 저장소에 GHCR 패키지 발행 권한을 부여합니다.
3. 릴리스 변경 사항을 병합합니다. `main`의 최신 커밋을 푸시할 때 실행된 CI, Contract integration, Packages, Images가 모두 통과할 때까지 기다립니다. Release 워크플로는 이 네 가지 결과를 확인합니다. Go 태그를 푸시하기 전에 연결된 GitLab 파이프라인도 확인합니다.

`platform/package.json`의 버전을 바꾸면 모든 런타임과 두 Docker 워크플로가 검사 대상이 됩니다. 해당 커밋에서 릴리스합니다. 그 뒤에 포털이나 Go 런타임만 수정하면 필수 워크플로가 생략될 수 있습니다. 수동 실행 결과는 누락된 푸시 검사를 대신할 수 없습니다.

## 태그와 GitHub 릴리스 생성

GitHub Actions에서 `main`을 선택하고 `tag=v1.1.0`, `publish=true`로 [Release](../.github/workflows/release.yml)를 수동 실행합니다. 워크플로는 `v1.1.0`과 `platform/runtime/go/v1.1.0` 태그를 한 번에 푸시합니다. 둘 중 하나라도 실패하면 두 태그 모두 변경하지 않습니다. 푸시가 성공하면 GitHub 릴리스를 만듭니다. Go 모듈이 하위 디렉터리에 있어 두 번째 태그가 필요합니다.

이어서 워크플로는 새 프로젝트에서 공개 Go 모듈 프록시와 JitPack을 통해 각 런타임을 받아 테스트합니다. 테스트가 실패해도 태그와 GitHub 릴리스는 그대로 남습니다. 기존 태그만 다시 검사하려면 `publish=false` 기본값으로 Release를 실행합니다.

`main`에서 `tag=v1.1.0`과 기본값 `target=verify`로 [Packages](../.github/workflows/packages.yml)를 실행합니다. 태그에 해당하는 패키지가 검증을 통과하면 발행합니다.

태그만으로는 패키지나 이미지 발행 여부를 확인할 수 없습니다. GitHub 릴리스에 변경 이력과 업그레이드 시 주의 사항을 기록합니다. 각 레지스트리에서 실제로 내려받을 수 있는 항목만 발행 완료로 표시합니다.

## 패키지 최초 발행

이미 등록한 패키지는 후속 버전 발행 절차를 따릅니다. Rust 최초 등록은 v1.0.0 전용입니다. npm을 처음 발행한다면 검증한 태그와 일치하는 압축 파일을 사용합니다.

### Rust 크레이트 등록

1. crates.io에서 이메일 인증을 마칩니다. 새 크레이트를 발행할 권한이 있는 단기 [API 토큰](https://crates.io/settings/tokens)을 만듭니다. GitHub의 `release` 환경에 `CRATES_IO_INITIAL_TOKEN`이라는 이름으로 시크릿을 등록합니다.
2. `main`에서 `tag=v1.0.0`, `initial_rust=true`로 Packages를 두 번 실행합니다. 한 번은 `target=ojak_http`를, 다른 한 번은 `target=ojak_kafka`를 선택합니다. 이 옵션은 `v1.0.0`의 두 크레이트를 발행할 때만 사용할 수 있습니다.
3. crates.io에서 두 크레이트의 버전을 확인합니다. 토큰을 폐기하고 GitHub 환경에서 시크릿을 삭제합니다.

### npm 압축 파일 발행

Packages 검증이 성공하면 해당 실행의 `npm-candidates`를 내려받아 `release/npm`에 압축을 풉니다. npm CLI로 공개 npm 레지스트리에 로그인합니다. `@ojak`에 발행할 권한이 있는 계정을 사용합니다. 저장소 루트에서 계정을 확인한 뒤 검증한 런타임과 CLI를 차례로 발행합니다.

```sh
npm whoami --registry=https://registry.npmjs.org/
npm publish ./release/npm/ojak-runtime-1.1.0.tgz --ignore-scripts --access public
npm publish ./release/npm/ojak-cli-1.1.0.tgz --ignore-scripts --access public
```

npm에서 두 패키지의 버전을 확인합니다. [npm 패키지](https://docs.npmjs.com/trusted-publishers/)와 [crates.io 크레이트](https://crates.io/docs/trusted-publishing)마다 신뢰할 수 있는 게시자를 설정합니다. 저장소는 `brody-0125/ojak`, 워크플로는 `packages.yml`, 환경은 `release`로 지정합니다. npm에서는 워크플로에 직접 발행 권한을 부여합니다.

## 후속 버전 발행

새 태그가 검증을 통과하면 `main`에서 `tag`에 새 버전의 태그를 지정하고 대상별로 Packages를 한 번씩 실행합니다. `initial_rust=false`를 유지하면 워크플로가 OpenID Connect(OIDC)로 인증합니다. `npm-runtime`, `ojak_kafka`, `ojak_http`를 먼저 발행하고 마지막에 `npm-cli`를 발행합니다. npm이 빌드 출처를 확인할 수 있도록 워크플로의 커밋과 태그가 가리키는 커밋이 일치해야 합니다.

## 이미지 발행과 검증

`main`에서 릴리스 태그와 `publish=true`를 지정하고 [Images](../.github/workflows/images.yml)를 실행합니다. 기본값인 `component=all`은 이미지 세 개를 모두 빌드하고 테스트합니다. 워크플로는 선택한 대상의 태그를 먼저 확인하고 하나라도 이미 있으면 발행을 중단합니다.

발행 도중 오류가 발생하면 GHCR에서 이미지별 태그를 먼저 확인합니다. 예를 들어 Kkachi에만 릴리스 태그가 있다면 그 태그는 그대로 두고, 같은 릴리스 태그로 `component=kkamagwi`를 지정해 Images를 실행합니다. 실행이 끝나면 `component=seopdari`로 한 번 더 실행합니다. 매번 이미지 세 개를 모두 테스트하지만 선택한 이미지만 발행합니다. 보관 대상을 선택할 수 있는 버전에서는 해당 이미지만 아티팩트로 업로드합니다. 이전 태그에서는 세 이미지가 모두 포함될 수 있습니다. 레지스트리가 접근을 거부하면 권한 문제를 해결한 뒤 다시 시도합니다.

각 실행의 요약에서 발행한 이미지의 다이제스트를 기록합니다. 처음 발행한 뒤에는 이미지별 공개 범위를 확인하고 로그인 없이 내려받을 수 있는지 테스트한 다음 사용자에게 알립니다.

새 프로젝트에 CLI와 각 런타임을 설치합니다. 발행이 도중에 멈추면 레지스트리를 확인하고 빠진 패키지만 다시 발행합니다. 이미 발행한 파일을 수정하려면 새 버전을 사용합니다.
