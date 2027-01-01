# Setup and configuration

[Reference](../README.md) / [한국어](setup.ko.md)

## Output language

Messages of the commands and MCP tools, and the files and code comments that `ojak` creates, are in English. Descriptions and names written in specs are shown as written, so search in the language the spec uses. The names of options and JSON fields, the exit codes and the error codes follow [interface conventions](../docs/conventions.md).

## Running the servers for development

`platform/local/up.sh <folder with specs>` runs Keycloak, Kafka, the registry, the mock server and the portal on this computer and registers the contracts in that folder. It requires Docker and Node.js 22.23.4 or later. The first run downloads images, which takes a few minutes. You can run it again at any time. After you get a new version of the platform, run it again. It builds and restarts only what changed. At the end it prints the addresses and the development accounts.

- It uses the same ports as `examples/commerce/tools/run-local.sh`, which runs the whole example, so run only one of them.
- To stop the servers, run `docker compose -f platform/local/compose.yml --profile '*' down`. With `-v`, the registered contracts are deleted too.
- The passwords are example values for this computer only. Do not use this compose file in production.

Generating code needs Java 11 or later. A service that uses Protobuf events also needs `protoc`. `Generators` in `ojak status` shows whether Java is there. If a tool is missing, `ojak add` and `ojak update` say how to install it and stop.

### Trying code that receives events

`ojak send-event <event>` builds one event from the examples in the contract and sends it to the real topic. You can check that your code reads the event without running the service that publishes it.

```sh
KAFKA_PASSWORD=temp-admin-kafka ojak send-event commerce.order.completed.v1
```

- It sends JSON and Protobuf events with the headers `ce_id`, `ce_type`, `ce_source` and `ce_time`. If the topic is missing, it creates the topic.
- `--data <file>` sends the JSON in a file and `--data -` the JSON from standard input. A value that breaks the contract is not sent.
- The CLI uses an example only when you omit `--data`. An explicit `null` must satisfy the contract. If the JSON schema allows it, the CLI sends the four bytes of `null` with the topic name as the key. This is not a Kafka tombstone.
- Use JSON strings for Protobuf `string` fields. For example, set `order_id` to `"0042"`, not `42` or `{"value":"0042"}`. A singular `null` leaves the field unset. A repeated element or map value cannot be `null`.
- For Protobuf `bytes`, use a standard or URL-safe base64 string, not an array of numbers. Padding is optional: `"+/8="` and `"-_8"` both encode the bytes `fb ff`. An empty string encodes zero bytes. A singular `null` leaves the field unset. Repeated elements and map values cannot be `null`.
- For Protobuf `bool` fields, use JSON `true` or `false`. For example, set `continues` in `commerce.wms.outbound-shortage.v1` to `false`, not `"false"`. A singular `null` leaves the field unset. A repeated element or map value cannot be `null`.
- For Protobuf `float` and `double`, use a number or a decimal string such as `"1.25e2"`. Normal rounding is allowed. A value such as `1e39` fits in a `double` but overflows a `float`. For non-finite values, use exactly `"NaN"`, `"Infinity"` or `"-Infinity"`. A singular `null` leaves the field unset. Array elements and map values cannot be `null`.
- For a Protobuf `Timestamp`, use an RFC 3339 string with `Z` or an explicit UTC offset, such as `2026-01-02T12:04:05.123456789+09:00`. The CLI preserves up to nine fractional digits. A singular `null` leaves the field unset. Array elements and map values cannot be `null`.
- For a Protobuf enum, use a declared name or a supported integer. For example, set `status` to `"STATUS_PICKING"` or `1`, not `"STATUS_PICKNG"` or `"1"`. A singular `null` leaves the field unset. The CLI checks each array element and map value before connecting to Kafka.
- For 32-bit Protobuf integer fields, use an integer within the field’s range. For example, `quantity_delta` in `commerce.wms.stock-adjusted.v1` accepts `1.0` and `"1e2"` but not `1.5` or `2147483648`. On invalid input, the CLI reports the field path and range before connecting to Kafka.
- For 64-bit Protobuf integers, quote large values such as `"9007199254740993"`. The CLI rejects unquoted numbers outside JavaScript’s safe integer range (−9007199254740991 to 9007199254740991) to avoid rounding. The value must fit the declared type: `"1e2"` encodes 100, but `"-1"` is invalid for `uint64`. A singular `null` leaves the field unset. Repeated elements and map values cannot be `null`. If this integer field supplies the Kafka key, use canonical decimal notation without leading zeros or a plus sign. For example, `"100"` and `"0100"` both encode 100 but produce different Kafka keys.
- In a Protobuf map, use `"true"` and `"false"` for Boolean keys. For integer keys, use decimal digits within the declared range, with a minus sign for negative numbers. Do not use leading zeros, a plus sign or exponents. The CLI rejects `"0"` and `"-0"` together because they represent the same integer. String keys such as `"0042"` retain their spelling.
- It stops if `KAFKA_BROKERS` is an address other than `localhost`, so that example events do not get into topics other people use.
- The receiving service needs a Kafka account and permission to read the topic. Add the subscription to the spec, then run `platform/local/up.sh` again with the folder that has those `specs`. It creates both. The user is the service name and the password is `temp-<service>-kafka`.
- If there is a service that `up.sh` has not seen before, it creates Kafka again, so the events in the topics are gone. It applies the topics and permissions again.

## Server addresses

Before you distribute ojak, write the addresses of your servers in `addresses` of `policy.yaml`. The file is part of the package, so developers, coding agents and commit hooks need no environment variables.

| Key | Server | Environment variable that comes first |
| --- | --- | --- |
| `registry` | Kkachi in front of the registry | `REGISTRY_URL` |
| `keycloakRealm` | Keycloak realm | `KEYCLOAK_REALM_URL` |
| `mockServer` | Mock server | `MOCK_SERVER_URL` |
| `portal` | Portal | `PORTAL_URL` |

If you write an address or a guide in `support`, `ojak` shows it when an account has no permission, so that people know where to ask.

### Checks on settings

`ojak` checks the settings before it runs a command. If a value is wrong, it says what to fix and stops with exit code 2. Success returns 0. A failed check returns 1, and an execution error returns 2. A job skipped because a newer commit exists returns 75.

- `policy.yaml`: unknown names, missing entries and values of the wrong type are all reported at once. It is also an error when `http.defaults` exceeds `http.limits`, or when the default of `delivery.attempts` is outside its minimum and maximum. You can leave out `addresses`, `support`, `usage`, `contractTest`, `approval` and `repositories`.
- `ojak.yaml`: the name in `service`, the form of paths and packages, and the values of `client`, `delivery` and `installed` are checked. If you change `delivery.attempts` without running `ojak update`, `ojak check` fails. A change of the default in `policy.yaml` is only reported, like a new version.
- Entries without effect: `ojak check` reports entries that do not change the generated code, with the reason. Examples are a top-level `package` in TypeScript, Go and Rust, `owned` in Rust, and `eventsOutput` or `delivery.attempts` in a service without events. The exit code does not change.
- Environment variables: addresses must start with `http://` or `https://`, `OJAK_HTTP_TIMEOUT_MS` must be a whole number of 1 or more, and the folder in `OJAK_ROOT` must exist.

### Environment variables

All of them are optional. The variables for server addresses are in "Server addresses" above.

| Environment variable | Use | Default |
| --- | --- | --- |
| `OJAK_CLIENT_ID`, `OJAK_CLIENT_SECRET` | Service account for CI and servers | The account logged in with `ojak login` |
| `OJAK_NO_BROWSER` | When set, login shows the address without opening a browser | Opens a browser |
| `OJAK_ROOT` | Top folder of the repository | Found upwards from the current folder |
| `OJAK_HTTP_TIMEOUT_MS` | Time to wait for a server, in milliseconds | `30000` |
| `OJAK_DEBUG` | When set, shows the original error text from a product | Not shown |
| `OJAK_BEARER_TOKEN`, `OJAK_SERVICE_KEY` | Token and service key to send in contract tests | The token is issued from `contractTest.tokens` in `policy.yaml`. The service key is the development key in `contractTest.serviceKey` of `policy.yaml` |
| `OJAK_GITLAB_TOKEN` | Token with which `ojak approval` calls the GitLab API | None |
| `REGISTRY_GROUP` | Apicurio group where contracts are registered and read | `registryGroup` in `policy.yaml` |
| `TEMPO_URL` | Tempo from which `ojak usage` reads actual calls | `addresses.tempo` in `policy.yaml` |
| `KAFKA_BROKERS`, `KAFKA_USERNAME`, `KAFKA_PASSWORD` | Kafka and account for `ojak topics`, `ojak usage`, `ojak send-event` and `ojak data-contracts check` | `localhost:9092`, `admin`, no password |
| `KAFKA_SASL_MECHANISM`, `KAFKA_SSL`, `KAFKA_CA_FILE` | Kafka authentication, use of TLS and private certificate | `plain`, TLS only when `KAFKA_CA_FILE` is set, none |
| `PORTAL_REALM_URL`, `PORTAL_MOCK_URL` | Addresses of Keycloak and the mock server for browsers, when they differ from the ones the server uses | Same as the server addresses |
| `XDG_CONFIG_HOME`, `XDG_CACHE_HOME` | Folders for login information and cache | `~/.config`, `~/.cache` |

`ojak` also reads `CI` and the `CI_*` variables that GitLab provides. Do not set them yourself.

## Project setup

Run `ojak init` in the project folder. `ojak` looks at files such as `go.mod` or `package.json` to find the language, then creates the files below. It does not overwrite existing files. If `.gitlab-ci.yml` already exists, it leaves the file as it is and shows the content to add. The jobs use the `test` and `build` stages, so if the file declares `stages`, add the missing ones too.

| File | Content |
| --- | --- |
| `ojak.yaml` | Service name, language and location of generated code |
| `.ojak/ojak.schema.json` | JSON Schema of `ojak.yaml`, for completion and error marks in editors |
| `AGENTS.md`, `CLAUDE.md` | Rules and tools for coding agents. If `AGENTS.md` exists, the content is added at the end, between two `ojak` comments |
| `.mcp.json`, `.codex/config.toml` | Configuration for Claude Code and Codex to run the ojak MCP server |
| `.githooks/pre-commit` | Runs `ojak check` on commits that change specs, `ojak.yaml`, GraphQL queries or generated code. If you are not logged in, it shows a notice and lets the commit through, and CI checks it again |
| `.gitlab-ci.yml` | Jobs that check contracts in an MR and register them on merge. Includes `ci/verify.yml` |

- The service name is the repository name of the Git remote `origin`. In a folder inside the repository, or without `origin`, it is the folder name. To use another name, add `--service`.
- If a Kotlin or Java project has one module named like `infrastructure`, `infra`, `adapter-out`, `adapter/out` or `outbound`, Ojak generates code there. It infers the package from existing source files. With no such module or several of them, `ojak` uses the module that has the `Application` class, and lists the candidates if there are several. In a TypeScript project that is not a browser app, a folder with one of these names, such as `src/infrastructure`, is used with `client` below it. To choose yourself, run `ojak init --output <folder or module>`.
- The first line of the `ojak.yaml` that `ojak init` creates is the location of the schema. Editors that use the YAML Language Server, such as VS Code with the YAML extension, read it to complete names and mark wrong values. For an existing `ojak.yaml`, `ojak init --refresh` shows the line to add. `ojak` creates the schema file, so do not edit it.
- If a React app has `@tanstack/react-query`, the setup generates hooks too. Otherwise it generates fetch functions only.
- Git does not store the commit hook setting in the repository. A developer who clones the repository must run `git config core.hooksPath .githooks` once.
- When the rules in `AGENTS.md` are older than the installed ojak, `ojak check` and `ojak status` say so. `ojak init --refresh` replaces only the text between the two `ojak` comments, and updates the schema, and the commit hook if you have not edited it. Keep your own rules outside the comments.
- `ojak status` checks the account, Keycloak, the registry, the mock server, the commit hook, the MCP settings and the agent rules. It shows how to fix each problem.
- To create a deployment job, include `ci/deploy.yml` in `.gitlab-ci.yml` and write your deployment commands. The job checks whether it is safe to deploy and records the version before and after deployment. It checks again after recording the rollout. If a concurrent deployment causes a blocking conflict under the target policy, the job restores the previous record and stops.
- To deploy to each environment at a different time, include `ci/deploy.yml` once per environment and pass `rules`. Without `rules` the job runs when a commit is merged to the default branch. Merging into the default branch `develop` deploys to `dev` in this example. Tag `stage` with `v1.2.0-rc.1` for `staging` or `main` with `v1.2.0` for `prod`.

  ```yaml
  include:
    - project: <platform repository>
      file: /platform/ci/deploy.yml
      inputs: { image: <image>, service: order, environment: dev, script: [./deploy.sh dev] }
    - project: <platform repository>
      file: /platform/ci/deploy.yml
      inputs:
        image: <image>
        service: order
        environment: staging
        rules: [{ if: '$CI_COMMIT_TAG =~ /^v\d+\.\d+\.\d+-rc\.\d+$/' }]
        script: [./deploy.sh staging]
    - project: <platform repository>
      file: /platform/ci/deploy.yml
      inputs:
        image: <image>
        service: order
        environment: prod
        rules: [{ if: '$CI_COMMIT_TAG =~ /^v\d+\.\d+\.\d+$/' }]
        script: [./deploy.sh prod]
  ```

  Contracts are published only from the default branch, so set the default branch of the repository to `develop` here. In GitLab, protect the tag pattern `v*`, or the deployment job does not receive `OJAK_PUBLISH_SECRET`. The job does not check which branch the tag was created on. A fix that changes a spec directly on `main` cannot be deployed until that contract is published from the default branch.
- In CI, `ojak publish`, `record-deploy` and `retire` change only services that the repository owns. The mapping of repositories to services is under `repositories` in `policy.yaml` and is compared with `CI_PROJECT_PATH`, which GitLab provides. When you create a repository, add one line to the platform repository. `ojak check` and `ojak can-i-deploy` do the same check in CI, so a missing line fails in the MR before merging. All repositories share the secret of `ojak-ci`, so this does not stop someone who edits `.gitlab-ci.yml` to call the registry directly. To stop that too, give each repository its own account.
- `ojak publish` and `ojak mock` change nothing if the default branch has a commit newer than this one. This prevents an old contract from becoming the latest version when an old pipeline runs again. The latest commit is found with `git ls-remote`, so the CI image needs `git`. An old commit can still run the deployment job again if its contracts are already registered, which is used to roll back a deployment.
- If you merge two MRs one after the other, the contracts of the earlier commit are not registered. Then `ojak can-i-deploy` and `ojak record-deploy` of the earlier commit stop with exit code 75 and do not deploy. `ci/deploy.yml` treats this code as a warning, so the pipeline does not fail, and the changes of the earlier commit are deployed with the later commit.
- The platform repository scans the Apicurio image for vulnerabilities with `ci/scan.yml`. It also checks the OS packages of the mock server's base image and its locked dependencies, and checks Kkachi, the authentication proxy written here, with `govulncheck`. This file has not been run on GitLab.
- The GitLab CI templates were tested only with gitlab-ci-local, not on a real GitLab. On your GitLab, write the platform repository and image under `ci` in `policy.yaml`, and register the secrets of three accounts as CI variables. The variable names are in "Login and permissions".

## Local and CI caches

The code generator and contract copies are stored in `${XDG_CACHE_HOME:-~/.cache}/ojak`, so the install folder can be read-only. `ojak` also keeps copies of parsed specs and of published contract versions and deployment records there, readable only by you. Ojak queries the registry for current versions before reusing cached content. Deployment decisions require current records. See [offline behavior](lifecycle.md#one-repository-per-service).

Copies unused for 30 days are removed. To keep them between CI jobs, set `XDG_CACHE_HOME: $CI_PROJECT_DIR/.cache` on the job and cache `.cache/ojak/` with a key that includes `$CI_COMMIT_REF_SLUG`, so that one branch cannot change the copies another branch reads.
