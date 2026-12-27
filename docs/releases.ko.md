# Ojak 릴리스 절차

[English](releases.md)

커머스 예시와 GitLab 비공개 패키지 설정은 [배포 가이드](distribution.ko.md)를 참고하세요. 이 문서는 공개 발행 후보를 만드는 방법을 설명합니다. 아래 버전은 예시입니다. 설치 방법을 안내하기 전에 각 저장소에 해당 버전이 있는지 확인하세요.

## 공개 패키지와 이미지 이름

| 구성 요소 | 발행할 이름과 버전 | 소비 서비스에서 사용하는 방법 |
| --- | --- | --- |
| CLI와 MCP | `@ojak/cli@1.0.0` | npm으로 설치하고 `ojak`을 실행합니다. |
| TypeScript | `@ojak/runtime@1.0.0` | HTTP에는 루트 모듈을, Kafka에는 `@ojak/runtime/kafka`를 사용합니다. |
| Java와 Kotlin | `com.github.brody-0125:ojak:v1.0.0` | Maven 저장소에 `https://jitpack.io`를 추가합니다. [JitPack](../jitpack.yml)이 JDK 21로 JVM 런타임을 빌드합니다. |
| Go | `github.com/brody-0125/ojak/platform/runtime/go@v1.0.0` | Git 태그 `platform/runtime/go/v1.0.0`을 사용합니다. 소스에서 쓰는 패키지 이름은 `gateway`입니다. |
| Rust | `ojak_kafka`, `ojak_http` | crates.io에서 `1.0.0` 버전을 받습니다. |
| Linux 컨테이너 이미지 | `ghcr.io/brody-0125/ojak-kkachi`, `ghcr.io/brody-0125/ojak-kkamagwi`, `ghcr.io/brody-0125/ojak-seopdari` | 태그 `v1.0.0`으로 릴리스를 식별합니다. 실제 배포에는 워크플로 요약에 표시된 이미지별 다이제스트를 지정합니다. |

npm 빌드 단계에서 공개 런타임 패키지 정보를 발행용 CLI에 반영합니다. 소스의 발행 제한은 유지합니다. 커머스 예시와 저장소에 커밋한 생성 코드를 검증할 때는 소스에서 설치한 CLI를 사용하세요.

## 발행 후보 검증

풀 리퀘스트를 열거나 `main`에 푸시하면 [Packages](../.github/workflows/packages.yml)가 실행됩니다. 이미지 빌드에 쓰는 파일이 바뀌면 [Images](../.github/workflows/images.yml)도 실행됩니다. 두 이벤트에서는 검증만 수행합니다. 아래 명령은 저장소 루트에서 각각 실행할 수 있습니다. Bash, Python 3.11 이상, `.nvmrc`에 지정한 Node.js, npm, JDK 21, `platform/runtime/go/go.mod`에 지정한 Go, Rust 안정 버전과 Cargo, C 컴파일러, CMake, Make, Perl, BuildKit을 지원하는 Docker가 필요합니다.

```sh
npm --prefix platform ci
node platform/release/npm.mjs
bash tools/test-npm-packages.sh
bash tools/test-jvm-package.sh
python3 tools/package-runtimes.py check 1.0.0
python3 tools/package-runtimes.py go 1.0.0
python3 tools/package-runtimes.py rust 1.0.0 --out release/rust
bash tools/test-images.sh
```

`release/npm`의 압축 파일 두 개와 `release/rust`의 크레이트 두 개를 확인하세요. JVM 검사는 임시 Maven 저장소에 게시한 POM을 별도 프로젝트에서 읽어 의존성을 확인합니다. Go 검사는 모듈을 별도 폴더에 복사해 테스트한 다음 소비 서비스 네 개를 검사합니다. 이미지 검사는 격리된 Docker 네트워크에서 세 서버를 실행하고 상태 확인 요청의 응답을 검사한 뒤 테스트 컨테이너를 정리합니다.

## 최초 발행 설정

1. npm 스코프와 크레이트 두 개의 이름을 사용할 권한을 확인합니다. 레지스트리가 최초 수동 발행을 요구하면 먼저 해당 절차를 마칩니다. [npm](https://docs.npmjs.com/trusted-publishers/)과 [crates.io](https://crates.io/docs/trusted-publishing)에서 신뢰할 수 있는 게시자로 저장소 `brody-0125/ojak`, 워크플로 `packages.yml`, 환경 `release`를 지정합니다. 이 워크플로로 npm에 직접 발행하려면 해당 권한을 부여합니다.
2. GitHub에서 `release` 환경을 만들고 배포 브랜치를 `main`으로 제한합니다. 별도 승인이 필요하면 필수 검토자를 지정합니다. 워크플로에서 환경을 참조해도 필수 검토자를 별도로 지정해야 승인 절차가 적용됩니다.
3. 저장소가 GHCR에 패키지를 게시할 수 있게 설정합니다. 첫 발행 후 이미지별 공개 범위를 확인하고 로그인 없이 이미지를 내려받을 수 있는지 검증한 다음 사용자에게 알립니다.

## 버전별 발행

1. 패키지 명세, 런타임 정책, 크레이트 잠금 파일, 문서의 버전 예시를 함께 수정합니다. CI와 계약 통합 테스트, 패키지 및 이미지 검사를 통과하면 병합합니다.
2. Go와 JVM 릴리스를 공개할 시점에 `main`의 최신 커밋에 `v1.0.0`과 `platform/runtime/go/v1.0.0` 태그를 함께 붙입니다. Go 모듈 경로에 하위 디렉터리가 있어 두 번째 태그가 필요합니다. 두 패키지를 새 소비 프로젝트에서 각각 받아 봅니다. Go 태그를 푸시하기 전에 연결된 GitLab 파이프라인도 확인합니다.
3. GitHub Actions에서 **Packages**를 선택하고 `main`에서 `tag=v1.0.0`, `target=verify`로 검증합니다. 발행할 때는 대상별로 한 번씩 실행합니다. `npm-runtime`, `ojak_kafka`, `ojak_http`를 먼저 발행하고 마지막에 `npm-cli`를 발행합니다. npm 작업은 빌드 출처를 확인하기 위해 워크플로의 커밋과 태그가 일치하는지 검사합니다. 기본값으로 실행하면 검증만 합니다.
4. 같은 태그로 `main`에서 **Images**를 실행합니다. 발행할 때만 `publish=true`를 지정합니다. 태그를 재확인하고 검증한 이미지를 불러옵니다. 대상 태그가 이미 존재하면 중단합니다.
5. 레지스트리에서 버전과 다이제스트를 확인하고 새 프로젝트에 CLI와 각 런타임을 설치합니다. 일부 발행이 실패하면 레지스트리를 먼저 확인합니다. 빠진 패키지만 개별적으로 재시도합니다. 이미 발행한 산출물을 고칠 때는 새 버전을 사용합니다.
