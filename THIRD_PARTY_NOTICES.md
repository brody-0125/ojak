# Third-party notices

The source in this repository is licensed under the [Apache License 2.0](LICENSE). Package managers download dependencies during the build. Docker pulls the images listed below. The Spring example includes the Gradle 8.14.3 wrapper scripts and JAR under the Apache License 2.0. Each dependency keeps its own license. The tables list direct dependencies. Consult the lockfiles and build files for transitive dependencies. Check them again before you redistribute a build. Among the transitive npm dependencies, `lightningcss` (MPL-2.0) and the libvips binaries of `sharp` (LGPL-3.0-or-later) are used to build the portal, and `argparse` (PSF-2.0) is used by the mock services in the commerce example.

## Ojak (npm)

| License | Packages |
| --- | --- |
| Apache-2.0 | `@bufbuild/protoc-gen-es`, `@grpc/grpc-js`, `@grpc/proto-loader`, `@grpc/reflection`, `@modelcontextprotocol/client`, `@modelcontextprotocol/node`, `@modelcontextprotocol/server`, `keycloak-js` |
| Apache-2.0 AND BSD-3-Clause | `@bufbuild/protobuf` |
| BSD-3-Clause | `protobufjs` |
| ISC | `yaml` |
| OFL-1.1 | `@fontsource-variable/asta-sans` (the Asta Sans font of the portal. The built site contains the font files, so its license is published with them as `asta-sans-license.txt`) |
| MIT | `@dagrejs/dagre`, `@tailwindcss/vite`, `ajv-formats`, `ajv`, `astro`, `graphql`, `jose`, `kafkajs`, `orval`, `pg`, `tailwindcss`, `zod` |

The portal also uses these packages to check and format its code. The build tools include `@astrojs/check`, `@types/node`, `prettier`, `prettier-plugin-astro` and `prettier-plugin-tailwindcss` (MIT), and `typescript` (Apache-2.0).

## Commerce example (npm)

| License | Packages |
| --- | --- |
| Apache-2.0 | `typescript` |
| BSD-3-Clause | `protobufjs` |
| ISC | `yaml` |
| MIT | `@tanstack/react-query`, `@testing-library/dom`, `@testing-library/react`, `@types/node`, `@types/pg`, `@types/react`, `@types/react-dom`, `ajv`, `ajv-formats`, `graphql`, `ioredis`, `jose`, `jsdom`, `kafkajs`, `openapi-backend`, `pg`, `react`, `react-dom`, `tsx`, `vitest` |

## Rust

| License | Crates |
| --- | --- |
| MIT | `axum`, `rdkafka`, `tokio`, `tracing`, `tracing-subscriber` |
| MIT OR Apache-2.0 | `anyhow`, `async-trait`, `base64`, `chrono`, `clap`, `deadpool-postgres`, `fastrand`, `hmac`, `http`, `percent-encoding`, `prost-build`, `protox`, `regex`, `reqwest`, `reqwest-middleware`, `serde`, `serde_json`, `serde_repr`, `sha1`, `sha2`, `thiserror`, `tokio-postgres`, `url`, `utoipa`, `utoipa-axum`, `uuid` |
| Apache-2.0 | `prost`, `prost-types` |
| BSD-3-Clause | `redis` |

## Go

| License | Modules |
| --- | --- |
| Apache-2.0 | `github.com/coreos/go-oidc`, `github.com/go-jose/go-jose` |
| MIT | `github.com/jackc/pgx`, `go.yaml.in/yaml` (with Apache-2.0 parts) |
| BSD-2-Clause | `github.com/redis/go-redis` |
| BSD-3-Clause | `github.com/twmb/franz-go`, `google.golang.org/protobuf`, `golang.org/x/oauth2` |

## Java and Kotlin

| License | Libraries |
| --- | --- |
| Apache-2.0 | Kotlin, Spring Boot, Spring Kafka, Apache Kafka clients, Jackson, jOOQ (open source edition), Netty, Apache Tomcat Embed, Micrometer, OpenTelemetry, springdoc-openapi, swagger-annotations, Konsist, Kover, snappy-java, Apicurio serializers |
| BSD-3-Clause | protobuf-java, protoc |
| BSD-2-Clause | PostgreSQL JDBC driver |
| MIT | SLF4J |
| EPL-2.0 | JUnit (tests only) |

## Tools downloaded at run time

| Tool | License |
| --- | --- |
| OpenAPI Generator 7.28.0 (the code generator of `ojak`) | Apache-2.0 |

Code that generators write into `generated/` folders follows the templates of OpenAPI Generator and orval. Some templates include snippets with their own notices, for example the Go client keeps a comment pointing to `gregjones/httpcache` (MIT). Keep those comments.

## Container images

The compose files and CI templates refer to these images. They are not part of this repository.

| Image | License |
| --- | --- |
| Apicurio Registry, Keycloak, Apache Kafka, Grafana Alloy, Trivy, distroless, Kubernetes pause (rancher/mirrored-pause) | Apache-2.0 |
| PostgreSQL | PostgreSQL License |
| Grafana, Loki, Mimir, Tempo | AGPL-3.0 |
| Redis 7 | RSALv2 or SSPLv1 (from 7.4) |
| Node.js | MIT |
| Go | BSD-3-Clause |

AGPL-3.0, SSPL and RSALv2 set conditions on offering the software as a service or on distributing changed versions. Review them before you use these images beyond local runs.
