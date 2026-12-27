# 충돌 변경분

[English](README.md)

`examples/commerce/`에서 패치를 하나씩 적용합니다. 변경의 영향을 확인한 뒤 해당 패치를 되돌리고 다음 패치를 적용합니다.

```sh
patch -p1 < conflicts/01-required-field-removed.patch
patch -R -p1 < conflicts/01-required-field-removed.patch
```

| 파일 | 변경 | 기대 결과 |
| --- | --- | --- |
| 01-required-field-removed | `order.confirmed`에서 `holds` 삭제 | 배포 전 차단, 이 필드를 쓰는 구독 서비스 4개 표시 |
| 02-breaking-rest-change | WMS 스캔 응답의 `remainingQuantity`를 `remaining`으로 변경 | 배포 전 차단, Rust 단말 표시 |
| 03-breaking-graphql-change | `ProductCard.soldOut` 삭제 | 배포 전 차단, 이 필드를 조회하는 쿼리 표시 |
| 04-same-name-different-type | 두 토픽의 `OrderLine`이 `skuId`를 문자열과 숫자로 다르게 정의 | 충돌 보고 |
| 05-stale-schema-reference | order의 AsyncAPI가 옛 `order.confirmed` 스키마를 참조 | `ojak lint`가 읽지 않는 파일을 차단, Apicurio 등록 검사에서도 차단 |
| 06-meaning-changed | 재고 증감 수량의 뜻만 총수량으로 변경 | 막지 않음. `ojak impact`가 설명이 바뀐 필드를 알려 주고, 뜻이 달라졌는지는 소유자가 판단 |
| 07-unreadable-delivery | `shipping.delivered` 토픽을 snappy로 압축하고 본문 앞에 스키마 ID를 붙이도록 변경 | 규칙 검사에서 차단 |
| 08-personal-data-leak | 이메일 필드를 `x-privacy` 없이 추가, 가입 이벤트를 받는 이유 삭제, 보관 기간을 30일로 변경 | 규칙 검사에서 차단 |

관문별로 확인한 결과는 [platform/README.ko.md](../../../platform/docs/ci.ko.md#ci가-막는-것)에 있습니다. 변경분을 적용하고 `tools/ci.sh`를 실행하면 직접 볼 수 있습니다.
