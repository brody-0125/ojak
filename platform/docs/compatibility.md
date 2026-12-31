# Registry and compatibility

[Reference](../README.md) / [한국어](compatibility.ko.md)

## Switching to another product

API paths, status codes and error bodies of products are only in `lib/adapters/`. Other modules use the functions of the boundary modules below. To use another product, write a file with functions of the same names and change the import of the boundary module. There is no loading of plugins chosen at run time.

| Function | Current implementation | Boundary module |
| --- | --- | --- |
| Contracts and versions, compatibility checks, proposals, deployment records, data contracts | `adapters/apicurio.js` | `lib/registry.js` |
| Seopdari (mock responses and contract tests) | `adapters/seopdari.js` | `lib/mocks.js` |
| Authentication | `adapters/oidc.js` | `lib/auth.js` |
| MR approvals and CI information | `adapters/gitlab.js` | `lib/approval.js` |

The authentication server address is found through OIDC discovery of `KEYCLOAK_REALM_URL`, and if that fails, Keycloak's standard paths are used. `ojak login` stores the found addresses and uses them again for token refresh and logout. `test/architecture.test.js` fails if a module that is not a boundary module imports an adapter or writes a product API path.

## Apicurio version

The Apicurio Registry server is 3.4.1. The Java Protobuf serializer of this example (`platform/interop/java`) is 3.4.0, the latest version published for Java.

## Compatibility rules

| Contract | Rule | Reason |
| --- | --- | --- |
| JSON Schema | FORWARD_TRANSITIVE | To allow added fields and block removed required fields |
| Protobuf | BACKWARD_TRANSITIVE | To allow added fields and block type and number changes |
| OpenAPI | BACKWARD | To block removed paths or response fields |
| GraphQL | Syntax check only | Apicurio does not block removed fields, so `ojak` compares separately with graphql-js |
| AsyncAPI | Reference check | To block references to unregistered schemas |

FULL is not used because it also blocks safe field additions. The results below were checked on Apicurio 3.4.0.

| Change | BACKWARD | FORWARD | FULL |
| --- | --- | --- | --- |
| Add a JSON field | Blocked | Passes | Blocked |
| Remove an optional JSON field | Passes | Blocked | Blocked |
| Remove a required JSON field | Passes | Blocked | Blocked |
| Add a JSON enum value | Passes | Blocked | Blocked |
| Change a JSON type | Blocked | Blocked | Blocked |
| Add a Protobuf field | Passes | Blocked | Blocked |
| Add a Protobuf enum value | Passes | Blocked | Blocked |
| Remove a Protobuf field | Blocked | Passes | Blocked |
| Remove a Protobuf field and mark its number `reserved` | Passes | Blocked | Blocked |
| Change a Protobuf type or number | Blocked | Blocked | Blocked |

Removing a Protobuf field with `reserved` also passes this rule. `ojak impact` finds it by comparing directly with the versions of deployed subscribers.

Write only the numbers of removed fields in `reserved`. Apicurio 3.4.1 expands a `reserved` range of a message into single numbers, so one line such as `reserved 100 to max;` uses up its memory and stops it. When a file reserves more than 10,000 numbers, `ojak` does not send it to the registry and shows the file and line. It does not count `reserved` in an enum or `extensions`. It cannot stop a schema that someone registers directly, without `ojak`.

Registering an earlier content of a contract creates a new version whose latest content is the earlier one. If that removes APIs or fields added in between, the registry refuses. After confirming that no service uses the added content, register with `ojak publish --allow-breaking <contract> --reason <text>`. Without a reason nothing is registered. The reason is saved with the registered version, and `ojak show <contract> --versions` shows it with the account that registered it. The registry reads the account from the login, so versions registered in CI show the publishing account (`service-account-ojak-ci`).

Event rules compare with every registered version. If an earlier version incompatible with the new one remains, every later change is refused too, so `--allow-breaking` changes the state of that version to `DISABLED` to leave it out of comparison. Compatible earlier versions stay. `ojak` also reads the content of `DISABLED` versions, so if a service is deployed with one, `ojak impact` and `ojak can-i-deploy` keep comparing with it. If the command stops partway after registering, run the same command again.

### What ojak compares itself

`impact`, `can-i-deploy` and `diff` compare the specs of the two deployed services directly. A breaking change is shown as `BREAKING`, and a change that the spec alone cannot decide is shown as `WARNING`. `WARNING` alone does not block deployment.

| Target | BREAKING | WARNING |
| --- | --- | --- |
| Request bodies and parameters | Added required field, required parameter or required body. Type change. Narrowed length, value, item count or property count range. Added `pattern`, `multipleOf`, `uniqueItems`. Field rejected by `additionalProperties: false`. Changed `style` or `explode` of array and object parameters | Changed `pattern`, added string format such as `email`, field, parameter or body no longer accepted |
| Authentication | A change that no longer allows calls with the earlier method or scopes | A change that drops only some of several methods |
| Content type | The sent format is not accepted, or the response is not in the format that is read | |
| Success responses | Removed required field in use, type change, removed required header, new status code | Removed optional field or optional header |
| Events | A used required field is removed, changes type, or can now be null, or a value is added to a JSON enum. For Protobuf: a field is removed, its number or wire type changes (such as an integer to `double` or an enum to `string`), it becomes `bytes`, or the number of an enum value changes | An optional field is removed. For Protobuf: a value is added to an enum, or a value is renamed under the same number |
| Integer and number formats | | A change of `format` that lets values exceed the reader's range or precision |
| GraphQL queries | The query is invalid in the new schema. A selected field changes type name or list-ness, or can now be null. An enum value is added to a response. An enum value of a variable is removed, a required input field is added, or the type of a required input changes | An optional input is removed or changes type, including when a default permits omission but the field stops accepting explicit `null`. A field argument stops accepting explicit `null` from a nullable variable even though an argument or variable default keeps the query valid. A variable input gains a new `@oneOf` constraint (unless its only field was already required). A type is added to a union or interface that the query handles by type (`__typename`) |

For Protobuf events, Ojak checks the field numbers in each subscriber `oneof`. If the publisher can send two of those fields together, the subscriber keeps only the last one it reads. Ojak blocks the change for a subscriber that reads both fields. Renaming the group without changing its members does not cause a block.

An explicit HTTP status takes precedence over `2XX`. Suppose a consumer expects a string for `200` and an integer for other success codes. If the provider removes the `200` definition and keeps only the integer schema under `2XX`, Ojak blocks deployment for that consumer. It compares the remaining range once. When an API describes its success response only with `default`, Ojak uses that response.

The name of a path variable does not appear in the address that is sent, so a change of only the name is not a problem. For a schema with a `discriminator`, the values that choose a schema and the fields of each schema are compared too. When `allOf` holds shared fields together with a `oneOf`, the shared fields are compared inside each variant. `readOnly` fields are left out of requests, and `writeOnly` fields out of responses.

At the root of an OpenAPI 3.1 request body or parameter, `true` accepts any value and `false` accepts none. Neither means the schema is missing. Ojak follows local references with only annotations and blocks a change when it finds a value that the new schema rejects but the previous one accepted. For example, `true` to `{type: string}` loses numbers. A change from `false` to a string schema loses no values. If a bounded check cannot decide, Ojak asks for manual review. This check does not cover nested Boolean schemas or query encoding.

For OpenAPI 3.1 request bodies and parameters, Ojak applies supported assertions adjacent to a Schema Object `$ref` together with its referenced schema. For direct references to a single explicit type, the check combines numeric bounds, string length, array size and uniqueness, and object property counts, declared required properties and property schemas. A recursive edge can have its own constraints without changing the referenced root. Other adjacent assertions or complex reference targets require manual review; Ojak reports a warning rather than treating a sibling as an overriding constraint. In particular, annotation-dependent keywords such as `unevaluatedProperties` are not rewritten as independent `allOf` branches. This is not a general inclusion proof. OpenAPI 3.0 references and generated response/event reading retain their existing behavior.

For strict request comparisons of tuples (`prefixItems`), a nonnegative maximum length in the previous schema limits the positions compared when it is a safe JavaScript integer. Each reachable position uses its own prefix or tail schema on both sides; the new length limits are still checked separately. Response and event readers retain structural comparisons.

For bounded tuple requests, reordering identical `allOf` branches that contain only `prefixItems` with primitive types and optional scalar enums is treated as an order-only edit. Changed branches still use the existing comparison, and unsupported assertions remain subject to manual review.

Apart from the verdict, `impact` lists places in the changed contracts where type, format or nullability differ under `Changed types`, including fields no service uses. In `--json` output this is the `typeChanges` field. `ojak impact --json` prints the same object as the MCP tool `check_impact`: `env`, `safe` and `contracts`.

The following are not compared for compatibility. In request bodies and parameters, changed declarations of `not`, `if`/`then`/`else`, `patternProperties`, `propertyNames`, `dependentRequired`, `dependentSchemas`, `contains`, `minContains`/`maxContains` and `unevaluatedProperties`/`unevaluatedItems` produce manual-review warnings at the affected schema paths. Literal property names containing dots or traversal characters are quoted, so `body["a.b"]` and `body.a.b` refer to distinct locations. The check detects changes, not whether those assertions tighten or loosen validation. An unchanged assertion creates no new change warning; unsupported adjacent reference constraints retain their separate warning. Response and event decoding is unchanged.

- Bodies of error responses (4xx, 5xx)
- Server addresses (`servers`), defaults (`default`), cookie responses, `links`, `callbacks`, `webhooks`
- Loosened length, range or `pattern` in responses and events. Generated code does not check these.
- `allowReserved` and `allowEmptyValue` of parameters
- The validation semantics of the JSON Schema assertions listed above
- OAuth token issuing addresses and OpenID Connect configuration addresses

## Using Apicurio's Java serializers

This example does not use Apicurio's Java serializers. Below are the results of sending messages with serializer 3.4.0.

| Setting | JSON | Protobuf |
| --- | --- | --- |
| Defaults | 5 bytes are added before the body, so ordinary consumers cannot read it | Not readable for the same reason |
| `apicurio.registry.headers.enabled=true` | Readable | Type information stays before the body, so not readable |
| The above plus `apicurio.registry.serde.send-type-ref=false` | Not tested | Readable |

For both JSON and Protobuf, other languages can read only when the body holds just the message. Java, Go and Rust could not read the Protobuf of the second row, and Node read a wrong value. With the registry off, a serializer that already received the schema keeps working, but a newly created one fails.
