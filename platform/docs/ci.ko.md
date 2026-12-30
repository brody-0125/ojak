# CI 및 상호 운용성

[사용 설명](../README.ko.md) / [English](ci.md)

CLI 종료 코드와 MCP 필드는 [배포 판정 기준](../../docs/compatibility.ko.md)을 참고하세요.

## CI가 막는 것

`examples/commerce/conflicts/`의 변경분을 검사마다 넣은 결과입니다. `test/gates.test.js`가 같은 결과가 나오는지 확인합니다.

| 변경분 | 규칙 검사 | Apicurio 등록 검사 | 배포 영향 |
| --- | --- | --- | --- |
| 01 이벤트 필수 필드 삭제 | | 막음 | 막음. `holds`를 쓰는 구독 서비스 4개 |
| 02 REST 응답 필드 이름 변경 | | 막음 | 막음. 실제로 깨지는 단말만 표시 |
| 03 GraphQL 필드 삭제 | | 막음(ojak이 비교) | 막음. web, app |
| 04 같은 이름, 다른 타입 | | 막음 | 막음 |
| 05 옛 스키마 참조 | 막음(ojak이 읽지 않는 파일) | 막음 | |
| 06 의미만 변경 | | | 막지 않음. 설명이 바뀐 필드와 쓰는 서비스를 `meaningChanges`로 알림 |
| 07 일부 언어가 읽지 못하는 전달 방식 | 막음 | | |
| 08 개인정보 표시, 이유, 보관 기간 누락 | 막음 | | |

규칙과 환경별 차단 여부는 `policy.yaml`에 있습니다. 호환성을 깨뜨리는 변경이 있을 때 `dev`와 `staging`에서는 보고만 하고, `prod`에서는 배포를 막습니다. 영향 분석은 배포 기록에 있는 소비 서비스만 대상으로 합니다. 필요한 제공 서비스의 배포 기록이 없으면 기본 정책은 소비 서비스의 운영 배포를 차단합니다. `--env`에는 `policy.yaml`의 `deployGate`에 있는 환경만 쓸 수 있습니다. 다른 이름을 적으면 명령이 실패하고 쓸 수 있는 이름을 알려 줍니다.

## 언어 간 메시지 테스트

네 언어로 메시지를 주고받은 결과입니다. `node platform/interop/run.js`로 다시 실행할 수 있습니다.

| 보내는 방식 | Java | Go | Rust | Node |
| --- | --- | --- | --- | --- |
| 본문만, 압축 없음 또는 gzip | 읽음 | 읽음 | 읽음 | 읽음 |
| 본문만, snappy, lz4, zstd | 읽음 | 읽음 | 읽음 | 실패. kafkajs가 지원하지 않음 |
| Apicurio Java 직렬화기 기본값(Protobuf) | 실패 | 실패 | 실패 | 우연히 읽음 |
| 헤더에 스키마 ID, 타입 정보는 본문에 남음(Protobuf) | 실패 | 실패 | 실패 | 틀린 값 |
| 헤더에 스키마 ID, 타입 정보 끔(Protobuf) | 읽음 | 읽음 | 읽음 | 읽음 |

그래서 본문에는 메시지만 담고 압축은 none이나 gzip만 허용합니다. 토픽의 `compression.type`도 스펙대로 맞춰, 발행자가 snappy로 보내도 브로커가 스펙의 압축 방식으로 바꿔 저장합니다.

같은 키는 발행한 언어와 상관없이 같은 파티션으로 갑니다. Rust 클라이언트는 기본 방식이 달라, 공통 코드에서 Java와 같은 방식(murmur2)으로 맞췄습니다. e2e 테스트가 이벤트마다 파티션을 확인합니다.

## Code First 산출물 전달

[Code First 계약 출처 선언](specifications.ko.md#코드에서-생성하는-계약의-출처-선언)을 쓰는 저장소는 기존 GitLab 템플릿에 산출물 생성 작업을 추가합니다. 다음 예시에서 `EXPORT_IMAGE`는 프로젝트의 빌드 도구와 Ojak이 설치된 버전을 고정한 이미지입니다. `tools/export-contracts.sh`는 내보내기가 하나라도 실패하면 0이 아닌 종료 코드를 반환하는 프로젝트의 스크립트입니다. 이 스크립트에서 생성 대상으로 정해진 파일만 먼저 지웁니다. `.ojak-export.json`은 Git에서 제외합니다.

```yaml
ojak:export:
  stage: .pre
  image: $EXPORT_IMAGE
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
  script:
    - unset OJAK_READ_SECRET OJAK_PROPOSE_SECRET OJAK_PUBLISH_SECRET OJAK_CLIENT_SECRET
    - ./tools/export-contracts.sh
    - ojak seal-contracts
  artifacts:
    paths: [specs/, .ojak-export.json]

ojak:check:
  dependencies: [ojak:export]
ojak:impact:
  dependencies: [ojak:export]
ojak:propose:
  dependencies: [ojak:export]
ojak:withdraw:
  dependencies: [ojak:export]
ojak:approval:
  dependencies: [ojak:export]
ojak:publish:
  dependencies: [ojak:export]
```

[GitLab의 `dependencies` 설정](https://docs.gitlab.com/ci/yaml/#dependencies)으로 기존 검사 템플릿의 작업 단계를 유지하면서 같은 파이프라인의 앞선 생성 작업에서 산출물을 받아옵니다. 생성 작업의 실패를 허용하거나 같은 브랜치의 이전 파이프라인 산출물을 쓰지 않습니다. 기본 브랜치의 등록 작업도 동일한 파일을 대상으로 등록 전에 다시 검사합니다. 배포 작업에서 계약을 읽는 경우 필요한 기존 산출물에 생성 작업의 산출물을 추가하고 실행 조건을 맞춥니다. 태그 파이프라인을 사용하면 그 조건도 포함합니다. 생성 작업 없이 배포가 진행되도록 설정하지 않습니다. 등록용 자격 증명은 필요한 작업에서만 사용하도록 CI 변수를 제한합니다. 위 예시는 프로젝트 코드를 실행하기 전에 Ojak의 레지스트리 자격 증명 변수를 해제하며, CI 변수의 범위 설정을 대체하지는 않습니다.

위 설정은 사용 예시이며 최종 배포 서비스를 실행했다는 뜻은 아닙니다. 확인 파일로 스테이징한 계약과 리비전을 검증합니다. 산출물과 실제 구현의 일치 여부는 별도 빌드 및 테스트로 확인해야 합니다.
