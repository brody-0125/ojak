# 인증 및 모의 서버

[사용 설명](../README.ko.md) / [English](access.md)

## 로그인과 권한

포털, `ojak`, CI는 모두 Keycloak으로 로그인합니다. Apicurio 앞에는 직접 만든 인증 프록시 까치(`kkachi/`, Go)가 있습니다. 까치는 Apicurio의 Pod에 컨테이너로 함께 배포합니다. 그래서 중앙 게이트웨이가 필요 없고, 네임스페이스에 배포할 권한만 있으면 됩니다. Apicurio는 `127.0.0.1`에서만 요청을 받으므로, 프록시를 거치지 않으면 호출할 수 없습니다. 모의 서버 섶다리(`seopdari/`)는 토큰을 직접 확인하므로 프록시를 두지 않습니다. Keycloak의 공개 키를 읽지 못하면 다시 로그인해도 해결되지 않으므로, 까치와 모의 서버는 `401` 대신 `503`으로 답합니다. 까치는 요청 본문을 10MB까지 받고, 더 크면 `413`으로 답합니다.

같은 프로그램을 포털 서버 까마귀(`kkamagwi`) 앞에도 둡니다(`auth/kkamagwi.yaml`). 로그인하지 않은 사람은 Keycloak으로 이동하고, 로그인하면 처음에 연 주소로 돌아옵니다. 레지스트리를 읽을 수 있는 사람만 페이지를 열고 포털 API를 쓸 수 있습니다. 까치와 까마귀는 한 Pod에서 실행하며, 까마귀는 `127.0.0.1`에서만 요청을 받습니다.

| 호출하는 쪽 | 인증 | 할 수 있는 일 |
| --- | --- | --- |
| 포털의 페이지와 API | Keycloak 로그인 뒤 암호화한 세션 쿠키 | 레지스트리를 읽을 수 있는 사람만 열기 |
| 모의 서버를 호출하는 포털의 패널 | 사람이 로그인해 받은 JWT | 역할에 따라 다름 |
| 개발자의 `ojak` | `ojak login`으로 받은 자기 JWT | 역할에 따라 다름 |
| CI의 MR 검사 | 서비스 계정 `ojak-ci-read` | 레지스트리 읽기만 |
| CI의 제안 | 서비스 계정 `ojak-ci-propose` | 제안과 제안용 모의 스펙 등록 |
| CI의 등록과 배포 | 서비스 계정 `ojak-ci` | 계약 등록, 모의 스펙 등록, 배포 기록 |
| 공용 MCP 서버 | 서비스 계정 `ojak-mcp` | 레지스트리 읽기만 |
| 포털 서버 까마귀 | 서비스 계정 `kkamagwi` | 레지스트리 읽기만 |
| 모의 서버를 호출하는 서비스 | 없음 | 예시 응답 받기 |

`ojak login`은 브라우저를 열고 로그인한 뒤 `127.0.0.1`의 임의 포트로 결과를 받습니다(authorization code + PKCE, RFC 8252). 브라우저가 열리지 않으면 터미널에 적힌 주소를 직접 엽니다. SSH 접속처럼 이 컴퓨터의 브라우저를 쓸 수 없으면 `ojak login --device`로 다른 기기의 브라우저에서 로그인합니다. 운영 realm의 `ojak-cli` 클라이언트에는 아래 설정이 필요합니다.

- Standard flow와 Device authorization grant 사용
- 유효한 redirect URI: `http://127.0.0.1/callback`(포트를 적지 않으면 Keycloak이 모든 포트를 받습니다)
- PKCE 방식: `S256`(`ojak login --device`도 PKCE를 보냅니다. 이 설정을 켜면 PKCE를 보내지 않는 이전 버전의 `ojak`은 로그인하지 못합니다)

로그인 정보는 `~/.config/ojak/login.json`에 소유자만 읽을 수 있게 저장합니다. 접근 토큰은 만료될 때까지 다시 쓰고, 여러 `ojak`이 동시에 실행돼도 갱신은 하나씩 합니다. 저장한 토큰은 로그인할 때 쓴 레지스트리와 모의 서버의 주소에만 보냅니다. 주소를 바꾸면 다시 로그인합니다. `ojak logout`은 `ojak`의 토큰만 폐기하고 포털의 로그인은 유지합니다.

CI 계정을 나눈 까닭은 브랜치에 푸시할 수 있는 사람이 `.gitlab-ci.yml`을 고쳐 MR 작업의 비밀 값을 쓸 수 있기 때문입니다. GitLab에는 아래 변수를 모두 마스킹해 등록합니다.

| CI 변수 | 계정 | 보호 변수 |
| --- | --- | --- |
| `OJAK_READ_SECRET` | `ojak-ci-read` | 아님 |
| `OJAK_PROPOSE_SECRET` | `ojak-ci-propose` | 아님 |
| `OJAK_PUBLISH_SECRET` | `ojak-ci` | 보호. 보호한 브랜치와 태그에만 전달 |

Apicurio의 역할은 그룹을 구분하지 못합니다. 그래서 `ojak-ci-propose`가 제안 그룹 밖에 등록하는 요청은 까치가 거절합니다. 모의 서버도 이 계정에는 제안의 스펙만 등록하게 합니다.

공용 MCP 서버는 레지스트리 읽기 권한이 있는 사람만 쓸 수 있습니다. 서버가 `ojak-mcp` 계정으로 계약을 읽으므로, 프록시가 호출한 사람의 역할을 먼저 확인합니다.

| 예시 계정(비밀번호 `temp`) | 그룹 | 레지스트리 읽기 | 레지스트리 등록 | 계약 테스트 |
| --- | --- | --- | --- | --- |
| `admin` | platform-admins | 가능 | 가능 | 가능 |
| `owner` | contract-owners | 가능 | 불가 | 가능 |
| `dev` | developers | 가능 | 불가 | 가능 |
| `guest` | 없음 | 불가 | 불가 | 불가 |

사용자, 역할, 클라이언트는 `auth/realm.json`에, 프록시가 여는 경로는 `auth/registry.yaml`, `auth/mcp.yaml`, `auth/kkamagwi.yaml`에 있습니다. 규칙에 없는 경로는 거절합니다. 로컬의 compose는 Pod와 같은 네트워크 구성을 흉내 냅니다.

쿠버네티스에는 `auth/k8s/`에 적힌 이미지를 먼저 빌드하고, `kubectl create namespace platform`을 실행한 뒤 `kubectl apply -k platform/auth`로 배포합니다. k3s 1.33에서는 Apicurio 구성의 배포를 확인했고, 섶다리와 포털의 Pod는 실행해 확인하지 못했습니다. 실제 환경에서는 `auth/kustomization.yaml`에서 테스트용 Keycloak, 데이터베이스, 비밀 값을 빼고 주소를 바꿉니다.

- `realm.json`의 비밀 값, `docker-compose.infra.yml`의 비밀번호는 이 예시에서만 씁니다. 실제 환경에는 옮기지 말고 새로 만듭니다.
- 로그인한 뒤 돌아올 주소로 `platform-portal` 클라이언트에는 `/signed-in.html`과 `/silent-check-sso.html`만, `portal-login` 클라이언트에는 `/-/signed-in`만 등록합니다. 운영 realm에서도 와일드카드 없이 적습니다. 비밀번호를 여러 번 틀린 계정은 Keycloak이 잠시 잠급니다.
- 화면 위쪽에는 로그인한 사람의 이름과 프로필 이미지가 나옵니다. 토큰의 `name`과 `picture` 클레임을 사용합니다. `name`이 없으면 사용자 이름(username)을, 이미지가 없으면 이름의 첫 글자를 보여 줍니다. Keycloak에는 처음에 `picture` 속성이 없습니다. 이미지를 보여 주려면 realm의 사용자 프로필에 `picture`를 추가하고 이미지의 주소를 저장합니다. 브라우저가 그 주소에서 이미지를 바로 내려받으며, 주소는 `https`로 시작해야 합니다.
- Keycloak이 멈추면 새 로그인이 멈춥니다. 이미 받은 토큰은 만료될 때까지 쓸 수 있습니다. 커머스에서는 고객과 단말의 새 로그인, 회원 가입이 멈춥니다. 서비스 사이의 호출은 Keycloak을 쓰지 않습니다.
- 모의 서버의 gRPC 모의 포트(9090)는 모든 주소에서 요청을 받습니다. 이 포트는 `NetworkPolicy`로 막으므로, 클러스터가 `NetworkPolicy`를 지원해야 합니다.
- 로그인한 사람은 계약 테스트의 대상 주소를 직접 적을 수 있습니다. 실제 환경에서는 모의 서버가 호출할 수 있는 주소를 테스트 환경으로 제한해야 합니다.
- TLS를 적용한 구성과 프록시를 여러 대 실행하는 구성은 테스트하지 않았습니다.

## 모의 서버와 계약 테스트

`ojak mock`은 레지스트리의 최신 OpenAPI에 예시를 채워 섶다리에 올립니다. OpenAPI 계약이 없는 경우에도 GraphQL 스펙과 JSON 이벤트를 등록합니다. 모의 서버에 등록할 수 있는 계약이 하나도 없으면 오류를 알립니다. 제안은 기존과 같이 REST 계약만 등록합니다. 모의 서버는 스펙과 테스트 기록을 PostgreSQL에 저장합니다. 동작과 배포 방법은 [섶다리 사용 및 배포 가이드](../seopdari/README.ko.md)에 있습니다.

포털의 API 페이지에서 모의 서버를 호출하고, 서비스 페이지에서 계약 테스트를 실행하고 지난 결과를 확인합니다. `ojak contract-test`가 알려 주는 주소도 포털입니다. 화면은 `portal/src/components/panels`에 있고, 브라우저가 로그인한 사람의 토큰으로 모의 서버를 호출합니다.

`ojak contract-test`는 모의 서버에 등록된 스펙으로 테스트합니다. 병합하기 전에 고친 스펙과 코드를 함께 테스트하려면 `--local`을 붙입니다.

```sh
ojak contract-test inventory --endpoint http://localhost:8085/api/v1 --local
```

- 이 저장소의 스펙을 읽어 이 컴퓨터에서 요청을 보냅니다. 모의 서버가 없어도 되고, 결과를 포털에 저장하지 않습니다.
- `--local` 없이 실행했는데 이 저장소의 스펙이 등록된 스펙과 다르면, 등록된 스펙으로 테스트했다고 알립니다.

Protobuf 이벤트는 모의 발행과 계약 테스트의 대상이 아니므로, `ojak data-contracts check`로 확인합니다.
