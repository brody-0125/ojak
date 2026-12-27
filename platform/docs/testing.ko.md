# 로컬 검증

[사용 설명](../README.ko.md) / [English](testing.md)

저장소 루트에서 각 명령을 독립적으로 실행합니다. 전체 플랫폼 테스트를 실행하기 전에 [통합 테스트 환경](../../CONTRIBUTING.ko.md#통합-테스트)를 시작합니다. 시나리오 테스트는 동시에 실행하지 않습니다.

```sh
(cd platform && npm run test:unit)
(cd platform && npm test)
```

## 언어 간 호환성 테스트

Kafka와 레지스트리를 시작하고 Java, Go, Rust 빌드 도구와 `protoc`를 설치합니다.

```sh
(cd platform/interop/java && gradle installDist)
(cd platform/interop/go && go build -o bin/interop .)
(cd platform/interop/rust && cargo build)
(cd platform/interop && node run.js)
```

## 구성 요소별 테스트

```sh
(cd examples/commerce/services/spring && ./gradlew test)
(cd platform/runtime/go && go test ./...)
(cd examples/commerce/services/inventory && cargo test)
(cd examples/commerce/services/display && npm ci && npm test)
(cd platform/kkachi && go test ./...)
(cd examples/commerce/auth/gateway && go test ./...)
(cd examples/commerce/services/storefront-bff && npm ci && npm test)
```
