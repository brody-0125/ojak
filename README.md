# Ojak

[한국어](README.ko.md)

Ojak manages API and event contracts across services. It generates integration code and checks proposed changes against the operations and fields that deployed services declare they use.

The CLI, portal and MCP server share a catalog of OpenAPI, AsyncAPI, GraphQL, JSON Schema and Protobuf contracts. Ojak generates code for Spring, Go, Rust, Node.js and frontend applications. Commit that code with the service so it can run without consulting Ojak or the registry.

See the [1.1.0 changelog](CHANGELOG.md) and [release guide](docs/releases.md). If several apps share code, use the [workspace configuration](platform/docs/generation.md) to map paths to apps. If you generate contracts from code, pair [source declarations](platform/docs/specifications.md) with [CI checks](platform/docs/ci.md).

## What you can do

| Task | Command |
| --- | --- |
| Find an API or event and inspect its contract | `ojak search`, `ojak show` |
| Generate a client for the operations and fields you use | `ojak add`, `ojak update` |
| Identify consumers affected by a change | `ojak impact` |
| Check a release against recorded deployments | `ojak can-i-deploy` |
| Find mock endpoints for an API under development | `ojak mock --list` |
| Give a coding agent access to the catalog | `ojak mcp` |

## Quick start

On Linux or macOS, install Bash, curl, Node.js 22.23.4 or later, npm and Docker with Compose v2. Start Docker. Run the commands below from the repository root. The first command restores executable permissions and the `examples/commerce/platform` symlink to `../../platform` if the archive lost them.

```sh
bash examples/commerce/tools/prepare-workspace.sh
(cd platform && npm ci && npm link)
platform/local/up.sh examples/commerce
```

The script starts Keycloak, Kafka, Apicurio Registry, Seopdari and the Kkamagwi portal. It registers the sample contracts without starting the commerce services. The first run downloads container images and can take several minutes.

Open the [portal](http://localhost:3100) or run the CLI below. Sign in with `dev` and password `temp`. The sample contracts use Korean, so the search term `배송` finds shipping contracts.

```sh
cd examples/commerce
ojak login
ojak status
ojak search 배송
ojak users commerce.order.confirmed.v1
cd ../..
```

This setup creates no deployment records. For events, `ojak users` also lists subscribers declared in the contracts. A subscriber marked `no deployment record` has no recorded deployment in the selected environment.

Before starting the [commerce example](docs/commerce-example.md), which records deployments, stop the platform with the command below. It keeps the volumes.

```sh
docker compose -f platform/local/compose.yml --profile '*' down
```

## Read a deployment result

Suppose a deployed order service declares that it reads the price field of a catalog response. Removing that field can block a catalog release. If `ojak can-i-deploy` returns `NO_COMPARISONS`, it found no integrations to compare. The default policy allows deployment in this case. Verify the records before you proceed. See [deployment decisions and release policy](docs/compatibility.md).

## Test the repository

From the repository root, run `bash tools/test-local.sh` for checks without Docker. Run `bash tools/test-integration.sh` separately for CLI and MCP checks with Docker services. See the [test prerequisites](CONTRIBUTING.md), [GitHub Actions CI](.github/workflows/ci.yml) and [Docker workflow](.github/workflows/integration.yml).

## Use Ojak in your services

Read the [distribution guide](docs/distribution.md) to choose the CLI, runtime packages and servers you need. Code generation can require Java 11 or later for OpenAPI and `protoc` for Protobuf events. Replace the example addresses in `platform/policy.yaml` and all local credentials before deployment.

The service templates in `platform/ci/` target GitLab CI. Tests use a local runner and a simulated GitLab server. Verify the templates in your GitLab environment.

## Repository guide

- [Platform reference](platform/README.md) and [use cases](platform/docs/use-cases.md)
- [Architecture](docs/ARCHITECTURE.md) and [17-service commerce example](docs/commerce-example.md)
- [Changelog](CHANGELOG.md), [contributing](CONTRIBUTING.md) and [security reports](SECURITY.md)

## License

Ojak uses the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for copyright notices and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for dependency and image licenses.
