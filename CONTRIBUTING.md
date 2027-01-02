# Contributing

[한국어](CONTRIBUTING.ko.md)

Read the [architecture](docs/ARCHITECTURE.md) before changing how Ojak components interact. Run the commands below from the repository root.

## Local checks

Use Bash, Git, Node.js 22.23.4 or later, npm, Python 3, tar and cmp. Both test scripts run `bash examples/commerce/tools/prepare-workspace.sh` to restore executable permissions and the `examples/commerce/platform` symlink after extraction.

```sh
bash tools/test-local.sh
```

The script runs `npm ci` for the CLI, Seopdari and the portal. It runs unit and local integration tests, checks and builds the portal, checks accessibility, installs the packaged CLI and TypeScript runtime in a temporary directory, and validates documentation links. These checks run without Docker. For CLI unit tests alone, run `(cd platform && npm ci && npm run test:unit)`.

## Integration tests

Stop any local Ojak or commerce stack first. Use a local Docker engine with a Unix socket, Compose v2, curl and GNU `timeout` or `gtimeout`.

```sh
bash tools/test-integration.sh
```

The script starts Keycloak, Kafka, Apicurio Registry, Kkachi, PostgreSQL and Seopdari in a temporary Compose project. It registers sample contracts, records a deployment, checks compatibility and runs CLI and selected MCP tests. It removes the test project and its volumes on exit.

[GitHub Actions CI](.github/workflows/ci.yml) checks documentation links and selects the affected jobs on pull requests and pushes to `main`. Changes to a runtime also test its consumers. Shared contracts, unknown paths or a missing baseline trigger the full matrix. Run `python3 tools/test-ci-scope.py` when changing the selection rules. [Docker workflow](.github/workflows/integration.yml) runs manually or on pushes to `main` that match its path filters.

### Full commerce tests

Follow the [commerce setup](docs/commerce-example.md) for the additional build tools. Start `examples/commerce/tools/run-local.sh`. After it prints `Ready`, run `examples/commerce/tools/run-mock.sh` in another terminal to start Seopdari. For code generation, also install `protoc`. Run the suites separately because they share services and data.

| Suite | Command |
| --- | --- |
| Platform | `(cd platform && npm test)` |
| Commerce scenarios on a fresh database | `(cd examples/commerce/e2e && npm ci && npm run seed && npm test)` |

See [component and cross-language tests](platform/docs/testing.md) and [package distribution](docs/distribution.md) for additional checks.

## Rules

- Change the contract first. Edit the spec under `examples/commerce/specs/`. From `examples/commerce/`, run `ojak update <service> --local` for unpublished changes or `ojak update <service>` for published contracts. Do not edit files under `generated/`.
- Check the impact of a spec change with `ojak impact --env prod` before you commit. `examples/commerce/tools/ci.sh` runs the same contract checks as the GitLab CI templates.
- Services other than `storefront-bff` follow hexagonal layering (`api`, `domain`, `infrastructure`). `domain` does not depend on the other two. Tests enforce this.
- Kotlin code follows the Kotlin coding conventions and the Konsist rules in `examples/commerce/services/spring/architecture-contract`. Use one public method per inbound port and one port per adapter. Use jOOQ instead of JPA or JDBC. Keep `@Transactional` off inbound adapters.
- Keep code specific to Apicurio, Seopdari, Keycloak or GitLab in `platform/lib/adapters/`.
- Write CLI messages and generated comments in English.
- README, setup and use-case documents are written in English with a Korean version (`*.ko.md`). Change both in the same commit.
- Do not commit secrets. The values in this repository that contain `temp` are placeholders for local runs only.

## Send a change

1. Open an issue first for a feature or a new API or event in the example.
2. Create a branch and keep each pull request focused on one topic.
3. Explain what changed, why and which tests you ran. Run the full suites if your change affects the commerce scenarios.

By contributing, you agree that your contribution is licensed under the [Apache License 2.0](LICENSE).

## Report a security problem

Do not open a public issue. Follow [SECURITY.md](SECURITY.md).
