# Changelog

[한국어](CHANGELOG.ko.md)

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- `ojak topics` reports when the assigned replica count differs from an explicit AsyncAPI setting or cannot be verified. It does not reassign replicas.

### Fixed

- OpenAPI 3.1 deployment checks now treat a response body schema of `true` like `{}`. Both block deployment when a client expects a specific type that the provider no longer guarantees.

- OpenAPI comparisons now report changes to request header descriptions, examples and defaults even when the header name changes case.

- OpenAPI comparisons no longer flag edits to a schema example when the parameter overrides it with named examples or an explicit null.

- OpenAPI impact reports now identify which success response changed when the same field has different descriptions, defaults or examples across status codes.

- The `send-event` command rejects unpaired UTF-16 surrogates in Protobuf strings and map keys before Kafka receives invalid text or altered identifiers.

- The `send-event` command rejects fractional Protobuf enum values before rounding can turn them into valid states. Integral values such as `1.0` and `10e-1` still work.

- Maintainers can retry a missing GHCR image after a partial release without resubmitting images that already have the release tag.

## [1.1.0] - 2027-01-02

### Added

- Event details now open on the schema. Switch to the receive command, declared consumers or change history without losing the selected fields or purpose.

- Select the app for local CLI update and check from explicit workspace modules; require an explicit selection before updating from a shared or ambiguous directory.

- Validate an optional explicit workspace topology for local apps, shared libraries and build-only modules without changing existing contract ownership or deployment records.

- Opt-in code-first contract declarations and export receipts bind staged specs and overlays to the current checkout and CI pipeline without changing contract identity.

- Strict request comparisons report changed unsupported JSON Schema assertions for manual review, without changing the default deployment policy.

### Changed

- Use React Flow for the service map and show the visible relations as a list. Moving a card still changes only its position, not the declared contracts.

### Fixed

- Delivery lint and event mocks now honor AsyncAPI message media types and document defaults. They ignore case and parameters when identifying JSON and Protobuf. JSON mocks exclude known Protobuf events even if the message omits or misstates its type.

- Lint and topic planning now reject counts that Kafka cannot encode: more than 32,767 replicas or 2,147,483,647 partitions.

- Selecting JSON response fields no longer changes multipart or JSON sequence representations. A multipart boundary containing `json` no longer prevents client generation.

- Protobuf subscribers can now generate code without selecting any member of a `oneof`. Ojak omits the empty group and keeps the original numbers of selected fields.

- Changing only the case of an OpenAPI parameter media type (for example, `application/json` to `Application/JSON`) no longer blocks deployment. Ojak still checks the schema and any parameters after the semicolon.

- Portal operation details and the JSON API now show parameter types and constraints declared through OpenAPI `content`. They no longer list `Accept`, `Content-Type` or `Authorization` header parameters as inputs.

- The event page, summary and service map now distinguish compact-only topics from topics with a segment age limit. Short intervals use exact units instead of fractional days.

- `ojak check` now tells publishers to verify that subscribers can read retained events before making a new JSON field required. Waiting for a fixed number of days cannot establish this on a compact-only topic.

- GraphQL compatibility reports now warn when a nullable variable inside an object or list literal stops accepting explicit null, even if a default keeps the query valid.

- Lint now checks each Kafka `cleanup.policy` entry before joining the list. Use `[delete]`, `[compact]` or both modes. Valid comma-separated strings still work.

- `send-event` and data contract checks now report unsupported precision when a JSON event number or a number in its schema would change on a JavaScript round trip. The CLI stops before sending a rounded value to Kafka.

- `ojak lint` now rejects invalid Kafka `retention.ms` values such as `true`, `[1]` and `"1e3"`. It still accepts integer milliseconds and decimal integer strings within the privacy limit.

- JSON Schema comparisons and lock digests now preserve numeric constraints that JavaScript would round. Ojak refreshes older registry copies before reusing them.

- `send-event` now preserves both Boolean keys in Protobuf maps and rejects invalid or conflicting integer keys before connecting to Kafka.

- `send-event` now checks 64-bit Protobuf integers before connecting to Kafka. It preserves exact quoted integers, handles integral exponents and rejects unsafe unquoted numbers instead of sending a rounded ID.

- `send-event` now accepts standard and URL-safe base64 with or without padding for Protobuf `bytes`. It rejects malformed input before connecting to Kafka instead of dropping or changing the data.

- CLI and MCP reports no longer flag changes to ignored OpenAPI header parameters (`Accept`, `Content-Type`, `Authorization`). They still report changes to query parameters with the same names.

- The mock form now sends OpenAPI JSON query examples as a single JSON value, including arrays, objects and empty strings. Explicit request text still takes precedence.

- CLI and MCP comparisons now report changes to defaults, descriptions and examples in OpenAPI parameter schemas declared under `content`. These notices do not block deployment.

- CLI and MCP search results no longer list `Accept`, `Content-Type` or `Authorization` header parameters as required inputs. Query parameters with the same names still appear when required.

- API history now shows parameter type changes when the schema is declared under `content`. The compatibility verdict is unchanged.

- OpenAPI 3.1 request checks now distinguish Boolean schemas from missing schemas. A local reference to `false` no longer causes a false block when a provider starts accepting strings.

- API change history now distinguishes parameters with the same name in different locations. Reordering them no longer shows a type change.

- OpenAPI compatibility checks no longer block deployments for `Accept`, `Content-Type` or `Authorization` declared as request header parameters. Security requirements and body media types are still checked.

- OpenAPI compatibility checks now compare response header schemas declared under `content`. They ignore `Content-Type` in the headers map and still check the media type of the response body.

- Reject malformed and overflowing Protobuf `float` and `double` values in `ojak send-event` before they reach Kafka as zero, NaN or infinity.

- Warn when a GraphQL field argument stops accepting explicit null from a nullable variable, even if a default keeps the query valid.

- Preserve nanoseconds in Protobuf timestamps sent by `ojak send-event`. Reject invalid dates, missing time zones and fractions longer than nine digits before connecting to Kafka.

- Warn when a GraphQL input field with a default stops accepting explicit `null`. Omitting the field still works.

- Reject unknown Protobuf enum names in `ojak send-event` before they can disappear or turn into a default value.

- Reject non-string values for Protobuf `string` fields before `ojak send-event` contacts Kafka. Distinct objects no longer become the same order ID and key (`[object Object]`).

- Keep the failing app in each `ojak check` recovery command. Following the suggestion from another app or a shared directory no longer targets the wrong lockfile.

- Validate explicit `null` in `ojak send-event --data` instead of sending an example. A nullable JSON contract sends the four bytes of `null`, not a Kafka tombstone.

- Apply relation type and personal data filters to the selected message on the service map. An excluded message no longer adds its neighbors or appears in Mermaid exports.

- Keep `ojak update` and `ojak check` scoped to the current service when its inferred name is `all`. Passing `all` explicitly still selects all services.

- Detect incompatible OpenAPI responses when a provider removes an explicit status such as `200` and falls back to `2XX`. Type reports also show changes when a provider adds an override.

- Block Protobuf changes that let a writer send multiple fields from the same subscriber `oneof`. The subscriber would keep only the last one.

- `ojak send-event` rejects non-boolean values for Protobuf `bool` fields before connecting to Kafka. Previously, it sent the string `"false"` as `true`.
- `ojak send-event` now rejects invalid 32-bit Protobuf integers before connecting to Kafka instead of truncating fractions or wrapping values outside the field range.
- Reject non-boolean `x-client-policy.idempotent` values during REST client generation so that `"false"` cannot enable retries.
- Refuse ambiguous JVM application placement during init rather than borrowing another application’s package; preserve an existing service manifest on repeated init.

- Bind AsyncAPI relative schema references from parsed YAML or JSON, not source spelling. Preserve referenced payload version changes and reject missing targets before publication writes.

- Code-first GraphQL SDL re-exports with identical parsed syntax trees retain the published version and matching consumer lock when only ignored characters change. Receipt validation still checks staged bytes.

- TypeScript response preprocessing preserves recursive collection references without exhausting the stack. The default generator reports unsupported recursive collection responses instead of silently emitting untyped aliases; the Orval fetch client supports the tested recursive aliases.

- Serialize overlaid JSON and flow-root OpenAPI documents with an unambiguous YAML root. Report an existing unreadable registry version without rewriting it or bypassing compatibility checks.

- The installed CLI resolves Orval from its package dependencies, allowing client generation when npm hoists dependencies.

- Code-first OpenAPI re-exports with safely comparable, identical parsed values retain the current registry version and matching consumer lock despite formatting or mapping order changes. Receipt validation still checks staged bytes.

- Contract search distinguishes required request bodies and unconditional fields from optional or media-specific body fields.

- Contract search uses effective OpenAPI operation parameters for required inputs and descriptions, omitting overridden path declarations.

- Derive REST retry policies from the effective required idempotency-key header, respecting operation overrides and ambiguous header declarations.

- OpenAPI meaning-change reports compare effective operation parameters instead of shadowed path declarations. Structural deployment verdicts remain unchanged.

- GraphQL impact reports identify which undeployed consumers must update their queries or generated code before rollout, without treating them as deployed consumers.

- MCP mock request diagnostics honor supported OpenAPI 3.1 tuple positions and boolean schemas while retaining OpenAPI 3.0 checks.

- GraphQL consumer lookup distinguishes same-named root fields and preserves unknown usage across rolling revisions. Use `RootType.field` for ambiguous names; unique names keep working.

- GraphQL consumer field paths preserve nested list dimensions so CLI, MCP and portal reader attribution agree with the contract shape.

- GraphQL variable compatibility checks warn when an input object gains a new `@oneOf` constraint. An equivalent single required field does not produce a warning.

- The mock CLI registers GraphQL-only and JSON-event-only catalogs without requiring an OpenAPI contract. Empty and unsupported-only catalogs report that no supported mocks exist.

- GraphQL mock generation and serving distinguish same-named query and mutation fields, including custom root type names. Unique bare example keys still work; ambiguous legacy keys require root qualification.

- Protobuf event code generation retains complete nested message selections when another field uses the same message type partially, regardless of declaration order.
- REST client code generation isolates per-operation field selections when operations reuse an OpenAPI response component. Other operations retain their declared fields and examples.

- MCP mock calls now keep same-named path, query and header parameters distinct. Unique bare names still work; ambiguous names require location maps.
- GraphQL compatibility checks compare selected output fields across root operation type renames. Compatible root-only renames remain allowed.
- Enriched AsyncAPI portal documents preserve distinct topic messages when producer aliases collide, without overwriting authored components.
- The portal and mock examples now honor OpenAPI operation-level parameter overrides, including local parameter references. Shared parameters in other locations remain available.
- The portal distinguishes same-named GraphQL root fields in consumer usage, operation IDs, search and navigation. Unique field IDs and links stay unchanged.
- The portal preserves REST response fields declared by all active consumer revisions, including unknown declarations during rolling deployment.
- GraphQL contract inspection distinguishes same-named query and mutation root fields; use `RootType.field` to select one when a bare name is ambiguous.
- Mock request body diagnostics preserve literal JSON property names, including escaped characters and numeric object keys, while distinguishing array indices.
- Strict request compatibility checks no longer report a break solely because identical primitive tuple assertions in a bounded `allOf` change order.
- Strict request compatibility checks ignore tuple positions beyond a proven maximum length of the previous request. Reachable items and tightened lengths are still compared.
- Strict OpenAPI 3.1 request comparisons preserve supported bounds, required fields and property constraints adjacent to schema references, including recursive uses. Unsupported adjacent assertions are reported for manual review.
- Strict request checks distinguish `oneOf` from `anyOf` for supported finite enums and concrete validation witnesses. When exclusivity is not established, the check can report an unresolved condition instead of treating the alternatives as interchangeable.
- Deployment checks compare fractional inclusive and exclusive bounds on integer requests using the accepted integer endpoints. Real-valued request bounds retain their open or closed semantics.

## [1.0.0] - 2026-12-27

### Added

- The [release guide](docs/releases.md) explains how to verify and publish two npm packages, two Rust crates, the Go and JVM runtimes and three GHCR images.
- CLI and MCP deployment reports include `verdict` and `allowed`. See the [decision table](docs/compatibility.md).
- Run `bash tools/test-local.sh` to test the CLI, MCP, Seopdari, portal and packaged modules without Docker. Run `bash tools/test-integration.sh` for Docker integration tests.
- The [distribution guide](docs/distribution.md) lists build tools, package formats and required services.

### Changed

- The commerce workspace now lives in `examples/commerce/`. Run example commands there.
- The private source manifests now use `@ojak/cli` and `@ojak/portal`. The executable is still `ojak`. Node.js 22.23.4 or later is required.
- The mock service now lives in `platform/seopdari/`. Existing integrations can keep using `MOCK_SERVER_URL` and `ojak mock`.
- The platform reference links to separate guides for setup, deployment, code generation and operations.

### Fixed

- The CLI tarball no longer includes a duplicate copy of the separately packaged TypeScript runtime.
- A check with no integrations no longer prints a positive compatibility message.
- Architecture tests now check hyphenated adapter names such as `example-client`.
- Deployment checks reject malformed records. The CLI rejects blank revisions before writing deployment records.
- `bash examples/commerce/tools/prepare-workspace.sh` restores missing workspace links and executable permissions after extraction.

[Unreleased]: https://github.com/brody-0125/ojak/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/brody-0125/ojak/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/brody-0125/ojak/releases/tag/v1.0.0
