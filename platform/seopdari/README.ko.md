# 섶다리(Seopdari)

[English](README.md)

섶다리는 나뭇가지와 흙으로 잠깐 놓았다가 때가 지나면 걷어내는 다리입니다. 상대 서비스가 준비되기 전에 대신 건너는 모의 서버이므로 이 이름을 씁니다.

섶다리는 Ojak의 모의 응답을 제공하고 계약 테스트를 실행합니다. 별도 PostgreSQL 컨테이너에 모의 응답 명세와 테스트 결과를 저장합니다.

저장소 루트에서 `examples/commerce/tools/run-local.sh`를 실행합니다. 서비스가 준비되면 다른 터미널의 같은 디렉터리에서 `examples/commerce/tools/run-mock.sh`를 실행합니다. 예시 저장소가 아니면 `platform/local/up.sh <specs가 있는 폴더>`가 다른 서버와 함께 실행합니다. `ojak`과 포털의 기본 주소는 `http://localhost:8586`입니다. 다른 주소는 `MOCK_SERVER_URL`로 설정합니다. 이 주소의 서버가 섶다리가 아니면 `ojak`은 오류를 알리고 멈춥니다.

## 하는 일

- `/rest/<제목>/<버전>/...`는 로그인 없이 스펙의 예시로 답합니다. 필수 인자가 없으면 400을 반환하고, 요청 본문은 검사하지 않습니다. 스펙에 있는 오류 응답을 받으려면 `Prefer: code=404`처럼 `Prefer: code=<상태 코드>` 헤더를 보냅니다. 스펙에 없는 상태 코드를 보내면 400과 함께 스펙에 있는 상태 코드의 목록을 반환합니다.
- `/api/tests`는 실행 중인 서비스에 예시 요청을 보내 상태 코드, content type, 본문을 확인합니다. `parameterValues`에 파라미터 이름마다 값을 적으면 예시 대신 그 값을 보냅니다. 서비스에 보낸 헤더와 이 값은 그 테스트에만 쓰고 저장하지 않습니다.
- `/api/mocks/<이름>`은 모의 스펙을 등록합니다. `manager` 역할이 필요합니다. 제안을 올리는 CI 계정은 제안의 스펙만 등록할 수 있습니다.
- `/api/tests`에 `runnerType: ASYNC_API_SCHEMA`를 보내면 이벤트 계약을 테스트합니다. `testEndpoint`는 `kafka://<서버의 브로커>/<토픽>`이고, 토픽은 그 AsyncAPI의 채널이어야 합니다. 테스트하는 동안 새로 들어온 메시지를 읽고 결과에는 값을 남기지 않습니다. `manager`가 아닌 `user` 역할도 실행할 수 있으므로, 실제 환경에서는 읽을 토픽의 권한만 이 계정에 줍니다.
- 응답 예시와 이벤트 예시의 `{{ uuid() }}`, `{{ now() }}`, `{{ timestamp() }}`, `{{ randomInt(1, 5) }}`, `{{ randomString(8) }}`, `{{ randomBoolean() }}`, `{{ randomValue(a, b) }}`를 바꿉니다. REST 응답에서는 `{{ request.params[이름] }}`처럼 요청의 값도 씁니다.
- `/api/services`와 `/api/tests/...`는 포털이 보여 주는 테스트 기록을 제공합니다.

## gRPC, GraphQL, Kafka 이벤트

`POST /api/artifact/upload`에 스키마(proto3, GraphQL SDL, AsyncAPI 3)를 올린 뒤 예시(`kind: APIExamples`)를 올립니다. 올리는 방법은 `acceptance/upload.mjs`에 있습니다. GraphQL SDL에는 `# mockId: <제목> : <버전>` 줄을 적습니다. `ojak mock`은 REST, GraphQL, JSON 이벤트를 등록합니다. gRPC는 직접 올립니다.

- GraphQL: `/graphql/<제목>/<버전>`. `APIExamples.operations`에서 조회와 변경 루트에 이름이 같은 필드가 있으면 스키마에 선언한 루트 타입명을 붙여 `Query.status`, `Mutation.status` (또는 `ReadRoot.status`, `WriteRoot.status`)로 구분합니다. 응답의 `data` 키에는 필드명만 적습니다. 이름이 유일한 필드는 기존 키를 쓸 수 있으며, 루트 타입명을 명시한 키가 우선합니다. 중복된 필드명만 사용한 기존 예시는 `ojak mock`으로 다시 만들거나 루트별로 직접 분리합니다. 선택한 루트에 해당하는 키 없이 중복된 필드명만 사용한 예시가 있으면 다른 루트의 응답을 반환하지 않고 400으로 알립니다.
- gRPC: 호스트의 9091 포트에서 unary 호출을 받습니다.
- 이벤트: 메시지 예시를 3초마다(operation에 `x-mock-frequency`가 있으면 그 초마다) `KAFKA_BROKERS`의 `<제목>-<버전>-<operation>` 토픽에 발행합니다. 모의 토픽은 서버가 만들고 메시지는 10분만 남깁니다. `examples/commerce/tools/run-mock.sh`는 `specs/asyncapi/`의 `<서비스>events-` 토픽에만 쓰기 권한을 줍니다. 다른 제목의 AsyncAPI를 올리려면 `kafka-acls.sh`로 그 접두어의 권한을 먼저 줍니다. 권한이 없으면 업로드는 성공하지만 발행되지 않습니다. 서비스 계정에는 `specs/`에서 구독(`receive`)하는 이벤트의 모의 토픽을 읽는 권한을 줍니다. 구독 서비스는 토픽 이름을 모의 토픽 이름으로 바꿔야 모의 메시지를 받습니다. 구독 계약을 바꾸면 `examples/commerce/tools/run-mock.sh`를 다시 실행합니다.

인수 조건과 실행 방법은 [ACCEPTANCE.ko.md](ACCEPTANCE.ko.md)에 있습니다.

## 하지 않는 일

REST와 JSON 이벤트 외의 계약 테스트, Avro, Kafka 외의 binding, 전용 화면은 만들지 않았습니다. `ojak contract-test`와 포털은 이벤트 테스트를 아직 호출하지 않습니다.

## 이미지

저장소 루트에서 이미지를 빌드합니다. 배포 명세에도 같은 이미지 태그를 사용합니다.

```sh
docker build -t commerce/seopdari:dev platform/seopdari
```

실행 이미지 `gcr.io/distroless/nodejs22-debian13:nonroot`에는 셸, BusyBox, npm이 없습니다. [GitLab CI 검사 작업](../ci/scan.yml)은 실행 환경의 기본 이미지와 lockfile에 명시된 의존성을 검사합니다.

## Kubernetes

`platform/auth/k8s/seopdari.yaml`이 서버 1대를 배포합니다. 이벤트 발행은 서버마다 따로 하므로 `replicas`를 늘리지 않습니다. `KAFKA_BROKERS`가 비어 있으면 이벤트를 발행하지 않습니다. gRPC 포트(9090)는 `NetworkPolicy`가 막습니다.
