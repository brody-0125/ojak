# Distributing Ojak

[한국어](distribution.ko.md)

See [Releasing Ojak](releases.md) for public package names, image tags and verification steps.

For the [commerce example](commerce-example.md), the services use local runtime sources. You can run the example without publishing any Ojak package. For separate service repositories, distribute the CLI and the runtime packages those services import. Deploy the servers your workflow uses.

## Tools and servers

Run commands from the repository root. The npm projects for the CLI, portal and Seopdari set `private: true`. The source release does not make them available on npm.

| Component | Build and artifact | Distribution and operation |
| --- | --- | --- |
| CLI and MCP, `platform/` | Node.js 22.23.4 or later and npm. `(cd platform && npm ci && npm pack)` produces an `@ojak/cli` tarball. | Share the tarball through your artifact store. Install it with npm. The same executable runs `ojak mcp` locally or `ojak mcp --http` as a service. |
| Kkamagwi portal, `platform/portal/` | npm and Astro build the server. The [Dockerfile](../platform/portal/Dockerfile) uses `platform/` as its build context. | Distribute the server image through a container registry. It reads the contract registry and serves pages at request time. |
| Kkachi proxy, `platform/kkachi/` | Go modules and Go 1.27.5 or later. The [Dockerfile](../platform/kkachi/Dockerfile) builds the binary in this directory. | Deploy the image alongside the protected service. Configure Keycloak and the upstream address for each instance. |
| Seopdari, `platform/seopdari/` | Node.js, npm and the [Seopdari Dockerfile](../platform/seopdari/Dockerfile) use this directory as the build context. | Deploy the image with PostgreSQL and Keycloak. Configure Kafka for event publishing and event tests. |

Build local images with Docker. The tags match the [development manifests](../platform/auth/kustomization.yaml). Replace them with your own registry paths and release tags before deployment.

```sh
docker build -f platform/portal/Dockerfile -t commerce/kkamagwi:dev platform
docker build -t commerce/kkachi:dev platform/kkachi
docker build -t commerce/seopdari:dev platform/seopdari
```

## Packages for generated code

The names below are examples from [policy.yaml](../platform/policy.yaml). Replace `gitlab.example.com` and `registry.example.com` with real hosts and use package names you control. Configure consumers to resolve them from the intended source before installing dependencies.

| Runtime | Build and package | Where consumers resolve it |
| --- | --- | --- |
| TypeScript, `runtime/node` | After `npm ci` in `platform/`, run `node platform/runtime/pack.mjs` from the repository root. It compiles JavaScript and declarations into an `@commerce/gateway` tarball. | An npm registry configured for the scope. Publish the generated tarball. The source manifest disables direct npm publication. |
| Kotlin and Java, `runtime/java` | Gradle 8, JDK 21 and Maven Publish produce the `commerce:gateway` JAR and metadata. | A Maven repository configured through `MAVEN_PUBLISH_URL`. Consumers use Gradle or Maven. For a local check use `gradle publishToMavenLocal` in `platform/runtime/java`. |
| Go, `runtime/go` | Go 1.27.5 or later. Match the module path in `go.mod`, `runtime.go.package` and consumer imports. | Go modules resolve the repository tag `platform/runtime/go/v1.1.0` for version `1.1.0`. For private Git access, configure credentials and `GOPRIVATE`. |
| Rust, `runtime/rust` and `runtime/rust-http` | Cargo builds `gateway` for Kafka and `gateway_http` for HTTP. | Generated Git dependencies use the same tag format as Go. To use a Cargo registry, replace `runtime.rust.git` with `runtime.rust.registry`, configure Cargo and publish both crates separately. |

Code generation can also require Java 11 or later for OpenAPI Generator, Maven Central access for its first download, and `protoc` for Protobuf events. Go Protobuf generation installs `protoc-gen-go` through the Go toolchain. The generated code belongs in the consuming service repository. Services run without calling Ojak or Apicurio for contract lookup.

## Infrastructure and release checks

The [local stack](../platform/local/compose.yml) uses Keycloak for sign-in and Apicurio Registry with PostgreSQL for contracts and deployment records. Kafka carries events. Tempo supports `ojak usage`. The contract registry does not distribute npm packages, JARs or container images. The [interoperability programs](../platform/interop) and the commerce example are test workloads.

1. Replace the sample addresses, package coordinates, project mapping, CI image and development credentials. Check the package manifests against the versions in `policy.yaml`. Install the CLI tarball in a clean project and test a generated client.
2. [GitHub Actions](../.github/workflows/ci.yml) runs checks. The [GitLab runtime template](../platform/ci/runtime.yml) requires explicit inclusion and a matching Go module tag. Its jobs publish npm and Maven artifacts. A Git tag alone does not run those jobs on GitHub.
3. The [GitLab portal template](../platform/ci/portal.yml) builds a Linux AMD64 image and requires a deployment image and script. Supply an image containing `ojak` for service CI. Arrange separate image builds for Kkachi and Seopdari. Test these templates in your GitLab environment before relying on them.
