# Local verification

[Reference](../README.md) / [한국어](testing.ko.md)

Run these commands individually from the repository root. For the full platform suite, start the [integration environment](../../CONTRIBUTING.md#integration-tests) first. Do not run scenario tests at the same time.

```sh
(cd platform && npm run test:unit)
(cd platform && npm test)
```

## Cross-language tests

Start Kafka and the registry. Install the Java, Go and Rust build tools and `protoc`.

```sh
(cd platform/interop/java && gradle installDist)
(cd platform/interop/go && go build -o bin/interop .)
(cd platform/interop/rust && cargo build)
(cd platform/interop && node run.js)
```

## Component tests

```sh
(cd examples/commerce/services/spring && ./gradlew test)
(cd platform/runtime/go && go test ./...)
(cd examples/commerce/services/inventory && cargo test)
(cd examples/commerce/services/display && npm ci && npm test)
(cd platform/kkachi && go test ./...)
(cd examples/commerce/auth/gateway && go test ./...)
(cd examples/commerce/services/storefront-bff && npm ci && npm test)
```
