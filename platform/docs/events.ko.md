# 이벤트 및 데이터 계약

[사용 설명](../README.ko.md) / [English](events.md)

## 토픽과 권한

토픽, 보관 기간, 파티션, 서비스별 읽기와 쓰기 권한을 AsyncAPI에서 만듭니다. AsyncAPI에 확장 필드는 쓰지 않습니다. 적지 않은 값은 아래 기준으로 채웁니다.

| 항목 | 적지 않았을 때 | 바꾸는 곳 |
| --- | --- | --- |
| 소유 서비스 | 토픽 이름에서 접두사 다음 부분. `commerce.order.confirmed.v1`이면 order | 바꿀 수 없음 |
| 파티션 | 3개 | 채널의 `bindings.kafka.partitions` |
| 보관 기간 | 7일. 직접 식별하는 개인정보가 있으면 3일 | 채널의 `topicConfiguration`에 `retention.ms` |
| 실패 토픽 | `<접두사><구독 서비스>.dead-letter.v1`, 3일 보관 | 바꿀 수 없음 |
| 처리 횟수 | 5회 | `ojak.yaml`의 `delivery.attempts`, 3~10회 |

기본값은 `policy.yaml`의 `delivery`와 `retention`에 있습니다. 신청은 AsyncAPI를 고치는 MR입니다. `ojak topics`는 계획만 보여 주고, 적용은 아래처럼 나눠 실행합니다. `ci/`의 작업은 토픽을 적용하지 않으므로, 병합한 뒤에 Kafka 관리자 계정이 있는 담당자가 환경마다 실행합니다.

| 명령 | 하는 일 |
| --- | --- |
| `ojak topics apply` | 토픽을 만들고 설정을 바꾸고 권한을 추가합니다. 회수할 권한은 보여 주기만 합니다. |
| `ojak topics apply --plan <해시>` | 지금 계획이 확인한 계획과 같을 때만 적용합니다. |
| `ojak topics apply --revoke --plan <해시>` | 스펙에서 빠진 권한도 회수합니다. `--revoke`에는 `--plan`이 필요합니다. |

- AsyncAPI 채널에 `bindings.kafka.replicas`를 명시하면 `ojak topics`는 기존 토픽의 파티션별 할당 복제본 수를 비교합니다. 동기화된 복제본(ISR)의 수나 토픽 생성 기본값은 비교하지 않습니다. 메타데이터가 불완전한 파티션은 미확인으로 표시합니다. 복제본 수가 다르면 먼저 Kafka에서 재할당 진행 여부를 확인하고 작업이 끝난 후 계획을 다시 조회하세요. 이 안내는 계획 해시에 포함되지 않으며 Ojak은 복제본을 재할당하지 않습니다.
- `ojak topics`는 계획의 해시를 출력합니다. `--plan`을 주면 적용하기 직전에 계획을 다시 계산하고, 해시가 다르면 아무것도 바꾸지 않고 달라진 항목을 알립니다. 계획은 `ojak topics`를 실행한 컴퓨터의 캐시에 저장하므로, 다른 컴퓨터에서 적용하다 해시가 다르면 달라진 항목 대신 지금 계획 전체를 출력합니다. 스펙에 없는 토픽이나 계정처럼 알려 주기만 하는 항목은 해시에 영향을 주지 않습니다.
- 다른 팀과 클러스터를 함께 써도 되도록, `policy.yaml`의 `topicPrefix`(예시는 `commerce.`)로 시작하는 토픽만 다룹니다. 권한은 스펙에 있는 서비스 계정이 이 토픽이나 자기 이름의 소비자 그룹에 가진 것만 회수합니다.
- 토픽 설정을 바꿀 때 `max.message.bytes`처럼 스펙에 없는 설정은 지금 값을 유지하고 계획에 표시합니다. 값을 읽을 수 없는 설정이 있으면 아무것도 적용하지 않고 직접 적용할 값을 알려 줍니다.
- 스펙에 없는 토픽과, 우리 토픽에 권한이 있지만 스펙에 없는 계정은 알려 주기만 합니다.
- 레지스트리에 연결하지 못해 저장해 둔 계약을 읽었으면 적용하지 않습니다.

Kafka에 연결하는 값은 환경 변수로 받습니다. `ojak`과 네 언어의 서비스가 같은 이름을 씁니다. 값이 잘못되었거나 비밀번호가 없으면 명령과 서비스가 시작할 때 멈춥니다.

| 환경 변수 | 값 |
| --- | --- |
| `KAFKA_BROKERS` | 기본값 `localhost:9092` |
| `KAFKA_USERNAME`, `KAFKA_PASSWORD` | `ojak`은 토픽과 권한을 관리하는 계정을 받고, 사용자 이름의 기본값은 `admin`입니다. 서비스는 자기 이름을 사용자 이름으로 쓰고 비밀번호만 받습니다. |
| `KAFKA_SASL_MECHANISM` | `plain`(기본값), `scram-sha-256`, `scram-sha-512`, `none`. `none`은 인증이 없는 Kafka입니다. 이 값을 적었을 때만 비밀번호 없이 연결합니다. |
| `KAFKA_SSL` | TLS를 쓰면 `true`. 기본값은 `false`이며, `KAFKA_CA_FILE`을 지정하면 `true` |
| `KAFKA_CA_FILE` | 사설 인증서를 쓸 때 PEM 형식의 CA 파일 경로 |

TLS와 인증 방식은 따로 고릅니다. 두 설정을 조합한 8가지를 모두 지원하며, 인증서 검증을 끄는 설정은 없습니다. 인증이 없는 Kafka는 어느 서비스가 연결했는지 알 수 없습니다. 이때 `ojak topics apply`는 토픽만 만들고, 권한은 적용하지 않았다고 알려 줍니다. 인증은 하지만 브로커의 권한 기능이 꺼져 있을 때도 마찬가지입니다.

`examples/commerce/tools/kafka-security.sh`는 테스트용 Kafka를 따로 띄우고, 조합마다 `ojak`과 Java, Go, Node, Rust 서비스가 연결되는지 확인합니다. 서비스를 빌드한 뒤 모두 종료한 상태에서 실행하며, 8분 정도 걸립니다. `examples/commerce/tools/kafka-security.sh up`을 실행하면 테스트용 Kafka만 띄우고 연결에 쓸 환경 변수를 출력합니다. 이 환경 변수를 `examples/commerce/tools/run-local.sh`와 `e2e`의 `npm test`에 모두 지정하면 TLS와 SCRAM을 쓰는 Kafka로 시나리오를 실행합니다.

## 개인정보와 데이터 계약

스키마 필드에 `x-privacy`(Protobuf는 주석 `@privacy`)로 `none`, `indirect`, `direct`를 적습니다. OpenAPI의 필드는 Overlay 파일에 적습니다. 등급에 따라 보관 기간의 상한이 정해지고, 개인정보가 든 이벤트를 구독하려면 AsyncAPI operation의 `description`에 이유를 적어야 합니다.

응답에 `direct` 등급의 값이 있는 API는 `x-allowed-callers`로 호출할 서비스를 제한하거나, 누구의 정보를 요청했는지 확인해야 합니다. `policy.yaml`의 `identity`에 적은 헤더를 필수로 받거나, 같은 곳에 적은 토큰으로만 호출하면 확인한 것으로 봅니다.

`ojak data-contracts publish`는 소유 팀, 목적, 등급, 최신성을 Apicurio의 데이터 계약 형식으로 등록합니다. 이 형식은 ODCS v3.1을 바탕으로 하지만 필드 이름이 달라 ODCS의 JSON Schema 검사는 통과하지 못합니다. Apicurio는 이 내용을 계약의 라벨로도 저장합니다. `check`는 토픽의 최근 메시지를 읽어 구조, 최신성, 표시하지 않은 개인정보를 확인하고 값은 출력하지 않습니다. 개인정보로 보이는 값은 이메일, 휴대전화 번호, 주민등록번호 형식만 찾습니다.

## 실제 사용 관계

HTTP 호출은 Tempo의 추적 기록, 구독은 Kafka 소비자 그룹에서 읽어 `ojak.yaml`, AsyncAPI와 비교합니다. 서비스 키가 없는 단말과 브라우저는 호출자를 알 수 없다고 표시합니다. `ojak usage`는 서비스마다 최근 추적을 5,000건까지 읽습니다. 드물게 호출하는 API는 기간을 나눠 확인해야 합니다. 호출이 Tempo에 기록되기까지는 몇 초에서 십여 초가 걸립니다.
