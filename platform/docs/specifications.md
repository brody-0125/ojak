# Contract specifications

[Reference](../README.md) / [한국어](specifications.ko.md)

## specs folder checks

`ojak lint` also blocks the cases below.

| Rule | What it blocks |
| --- | --- |
| `unread-file` | A file under `specs/` that `ojak` does not read. Put contracts directly in `specs/openapi`, `specs/asyncapi`, `specs/graphql` or `specs/json-schema`, or in `specs/proto/<prefix>/<service>/v<version>/`. An overlay file is named after its OpenAPI file. Only files ending in `.yaml`, `.yml`, `.json`, `.graphql`, `.graphqls`, `.gql` or `.proto` are checked, and hidden files are not. |
| `same-title` | An OpenAPI document with the same `info.title` and `info.version` as that of another service. The mock server tells specs apart by these two. |
| `unknown-service` | A contract whose file name is not a known service, or an unknown name in `x-allowed-callers` or `x-draft`. Known services are those under `repositories` and `approval.services` in `policy.yaml` and projects with an `ojak.yaml`. Nothing is checked if `repositories` is empty. |
| `schema-mistake` | A schema in an OpenAPI document or a JSON Schema that can be read but does not say what its author meant: a type that does not exist, a misspelled keyword such as `requried`, a name in `required` that is not in `properties`, an empty `enum`, an `enum` value that differs from the type, a minimum above its maximum, a `pattern` that JavaScript cannot read, or a JSON name written twice. Parts of `allOf`, `oneOf` and `anyOf` may require fields of the other parts. |

The `openapi-version` rule stops a document marked `openapi: 3.0.x` that uses the syntax of 3.1, such as `type: [string, 'null']` or `const`. The code generator cannot read it. The message shows the line and how to fix it. `ojak` reads OpenAPI 3.0 and 3.1. Duplicate addresses or `operationId` values cause `lint`, `check` and `impact` to stop and report the line. The same applies to path variables missing from `parameters` and a `$ref` pointing to another file.

`ojak` reads AsyncAPI 3.x. Write one message for each topic, and the topic name in `name` of the message. The `payload` of a JSON event must be a `$ref` to the schema file of that topic. Generated code uses the schema found by the topic name, so `lint` stops a document that points to another schema.

## Extension fields in specs

The original OpenAPI file uses only standard syntax. Extension fields go into `<service>.overlay.yaml` in the same folder, in the OpenAPI Overlay 1.0 format.

```yaml
overlay: 1.0.0
info: { title: catalog extension fields, version: 1.0.0 }
extends: ./catalog.yaml
actions:
  - target: $.paths['/products'].post
    update: { x-allowed-callers: [backoffice] }
```

| Extension field | Where | Meaning |
| --- | --- | --- |
| `x-allowed-callers` | API | Services that may call it. Without it, every service may call it |
| `x-client-policy` | API | Hints for timeouts and retries |
| `x-draft` | API, field of a successful response | Not yet implemented, and the consumers to review it |
| `x-privacy` | Schema field | Personal data level |

- If a field needs `x-privacy` or an API needs `x-allowed-callers` and the overlay file does not exist yet, `ojak lint` and `ojak check` print the content to create it with.
- Every command uses the original spec merged with the overlay. The merged spec is what gets registered.
- The Overlay standard treats a `target` that matches nothing as success. Then a renamed path could silently lose its call restriction. So if nothing matches, `ojak` shows the file and line and fails every command.
- A `target` must point to a single item. Expressions that select several items, such as `$.paths.*`, and `remove` are not accepted.
- Write `x-privacy` of JSON Schema directly in the schema file. Overlays are only for OpenAPI.

## Services that generate specs from code

A spec can be generated from code instead of written by hand. Put the generated file at `specs/openapi/<service>.yaml` and the rest of the `ojak` flow is the same. Extension fields are in the overlay file, so regenerating the spec does not remove them.

| Service | Tool | Regenerate the spec |
| --- | --- | --- |
| payment (Spring) | springdoc 2.8 | In `services/spring`, `gradle :payment:api:test -PwriteSpec` |
| inventory (Rust) | utoipa 6 | In `services/inventory`, `cargo run -- openapi > ../../specs/openapi/inventory.yaml` |

- Unit tests of both services fail if the spec in the repository differs from the one generated from code. They run without a database or Kafka.
- springdoc is used only in tests. No production server exposes the spec.
- A handwritten spec can differ from what the server does. The specs generated from code state that inventory answers 400 to an empty `skuIds` and that payment rejects empty strings and negative amounts.
- When such a difference makes a request condition stricter, the registry sees an incompatible change and refuses to register it. The server behaves the same, so after confirming with `ojak impact` that no service breaks, the platform owner registers one contract by name with a reason, such as `ojak publish --allow-breaking payment-openapi --reason "No service uses it"`. The command removes the compatibility rule of that contract, registers it, and puts the rule back. For event contracts it also changes the state of earlier versions, as described in "Compatibility rules".
