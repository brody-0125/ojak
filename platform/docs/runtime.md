# Runtime packages and failure handling

[Reference](../README.md) / [한국어](runtime.ko.md)

## Publishing the common packages

Generated code uses the common packages in `platform/runtime`. A service outside the platform repository gets them from a private package registry, so the platform team publishes them once before services connect.

1. Under `runtime` in `policy.yaml`, change the package names to your own. The Go module name is the address of the platform repository followed by `/platform/runtime/go`. Give `runtime/go/go.mod` the same name.
2. Include `platform/ci/runtime.yml` in the `.gitlab-ci.yml` of the platform repository.
3. Push a tag with the version in `policy.yaml`, such as `platform/runtime/go/v1.1.0`.

| Language | Source of the package | What the service sets up |
| --- | --- | --- |
| TypeScript | GitLab package registry (npm) | The registry address of the scope and a token in `.npmrc` |
| Kotlin, Java | GitLab package registry (Maven) | The registry address and a token under `repositories` in `build.gradle.kts`. With Maven, the registry address under `repositories` in `pom.xml` and the token in `settings.xml` |
| Go | The tag in the platform repository | The GitLab address in `GOPRIVATE`, and Git credentials |
| Rust | The tag in the platform repository. With a Cargo registry, write `registry` instead of `git` under `runtime.rust` | Git credentials |

- Always set the registry address, so that these names are never installed from a public registry. Anyone could publish a package with the same name there.
- The CI job fails if the version in the tag differs from `policy.yaml` or is already published. To raise the version, change `policy.yaml` and the package file of each language together.
- To publish without CI, upload the file that `node platform/runtime/pack.mjs` creates with `npm publish`, and run `gradle publish` in `platform/runtime/java` with `MAVEN_PUBLISH_URL` set.

The code generator jar is downloaded from Maven Central the first time it is used. `ojak` checks the SHA-256 of the downloaded and cached file on every run, and if it differs from the value in `lib/generation/codegen.js`, deletes the file and stops. Change this value when you upgrade the generator.

## Declaring the fields you use

Only the fields listed in `ojak.yaml` are in the generated types. Code that reads an unlisted field does not compile, so declarations and real use cannot drift apart. When a provider removes a field, `ojak impact` reports only the services that use it as broken.

- Write nested fields like `skus[].price`. Inside a YAML `[]` list, quote it, as in `"skus[].price"`.
- To use every field, write `all`. The storefront-bff APIs that pass responses through do this.
- There is no syntax to exclude fields. `ojak fields catalog-api getProduct --except description` writes out the remaining fields as a list.
- Without a field list, all fields are considered used. `ojak check` reports this without failing.
- When a service that wrote `all` or listed no fields is reported as broken, the report adds a sentence asking you to check whether it really uses the field.
- Type names of responses with selected fields come from the API name. The response of `getProduct` is `GetProductResult`, and the `Sku` inside it is `GetProductSku`. With `all`, the names from the spec are used.
- Request bodies and error responses are not trimmed. You can select fields in a response that combines objects with `allOf`. You can also select fields in an object that may be null, written as `anyOf: [object, null]`. Field selection does not work for responses that combine two or more schemas with `oneOf` or `anyOf`, or when the parts of `allOf` define the same field differently, so write `all` for those.
- A response written with `oneOf` or `anyOf` becomes a type that can be read in each language. With a `discriminator`, Kotlin and Java get one parent type and a subtype for each schema. Without one, they get a single class that has the fields of every schema, and only the fields that every schema requires are required. If you omit `mapping`, ojak uses the single value that each schema allows for that field, or else the schema name. Shared fields written beside `oneOf` or `anyOf`, or together with them in `allOf`, are part of the type in every language. When the schemas in `oneOf` or `anyOf` differ only in `required`, they are read as one object.
- If you select fields of an object that has a `discriminator`, the generated type has only those fields and no subtypes.
- In Kotlin and Java, the spec decides whether null is sent, not the Jackson settings of the service. An optional field that you do not set is left out, and a required field that allows null is sent as null.
- `type: string` with `format: decimal` is a string in every language, so `"10.50"` stays as written.
- A query parameter that is an object becomes one argument per field, with the name that is sent: `filter[owner]` with `style: deepObject`, or the field name with the default style. In code it is called `filterOwner`. An object that allows any key stays a map. A parameter written with `content: application/json` takes JSON text.
- An array in a form is sent once per value, and an object in `multipart/form-data` is sent as a JSON part. In Kotlin and Java, a file response is saved as a temporary file. Delete it when you are done.
- In TypeScript, a date in an array or a header is a string, such as `2026-01-02`.
- When an object has both listed fields and `additionalProperties`, the generated Kotlin and Rust types keep only the listed fields. TypeScript, Go and Java keep the other fields too.
- When two fields of one object would get the same name in the generated code, such as `type` and `@type`, the later one gets a number (`type2`). The name in the JSON does not change.
- Names that a language cannot use are changed in the generated code only, for example `true` to `_true` in Java. Field names in Korean are kept, and Go puts `X` in front so that other packages can read them (`X상태`). An object or enum written inline in such a field gets its own type name, such as `OrderValue`. Parameters follow the same rule: `filter[created-at]` becomes `filterCreatedAt`, and Go puts `x` in front of a Korean parameter name.
- If you pick different fields of one schema in two places, such as `from.name` and `to.zip`, each place gets its own type. The second type gets a number (`GetParcelPerson2`).

## Timeouts and retries

A common timeout and retry policy applies to REST calls between services. `ojak` decides the values for each API and writes them into code, and the common code of each language enforces them. Values override each other in the order below. `x-client-policy` goes in the overlay file.

| Order | Where it is set | Example |
| --- | --- | --- |
| 1. Shared default | `http.defaults` in `policy.yaml` | 3 s in total, 1 s per attempt, up to 2 attempts |
| 2. Provider hint | `x-client-policy` in OpenAPI | Payment approval waits for the payment gateway, so 10 s |
| 3. Consumer exception | `timeoutMs`, `attemptMs`, `attempts` of an API in `ojak.yaml` | Scans from terminals on wireless networks: up to 3 attempts |

```yaml
uses:
  wms:
    apis:
      recordScan: { fields: [remainingQuantity], attempts: 3 }
```

- Only requests that give the same result when sent again are retried: GET, HEAD, PUT, DELETE and requests with a required `Idempotency-Key` header after operation-level parameter overrides. Header names are matched without regard to case; ambiguous declarations of that header do not imply repeatability. A same-named query parameter does not qualify. For a POST that only reads, the provider writes `x-client-policy: { idempotent: true }`. Others are sent once.
- Use an unquoted boolean for `x-client-policy.idempotent`. Set it to `false` to disable retries even for a GET. Omit the field to use the method and header rules. Client generation rejects strings such as `"false"`, numbers, lists, objects and explicit `null`.
- Retries happen only on connection failure, timeout, 429, 502, 503 and 504. Waits vary slightly, and if `Retry-After` gives seconds, that long is waited. If waiting would exceed the total limit, the call fails at once.
- If an exception exceeds the limits in `http.limits` (10 s, 3 attempts), no code is generated.
- When the shared defaults change, `ojak check` reports it without failing. Run `ojak update` to apply the new values.
- APIs called from browsers are not covered. Front-end timeouts are set in `http.ts`.
- The default values in `policy.yaml` are examples. Set them from the response times of your running APIs.

The common code of Java, Go, Rust and Node was tested in 10 identical situations, such as transient errors, dropped connections, late bodies and timeouts, with the same results.

## When a call fails

Call the generated client through a function of the common code, and the errors of each language become one form.

| Language | How to call | Error |
| --- | --- | --- |
| TypeScript | `remote('order', orders.getOrder({ orderId }))` | `RemoteError` |
| Go | `gateway.Call("order", orders.GetOrder(ctx, id).Execute)`, or `gateway.Run` without a response body | `*gateway.RemoteError` |
| Kotlin (same methods in Java) | `RemoteException.call("order") { orders.getOrder(id) }`, or `RemoteException.run` without a response body | `RemoteException` |

| Kind | Meaning | What to do |
| --- | --- | --- |
| `rejected` | A 4xx other than 429. Sending it again gives the same result | Turn it into a business error by its `code` |
| `unavailable` | Connection failure, timeout, 429 or 5xx | Send an idempotent request again later |
| `protocol` | The response differs from the spec and cannot be read | Check which version the provider deployed |

- `status` is 0 when no response arrived. TypeScript, Kotlin and Java also give 0 when they cannot read a successful response.
- The kind is also `protocol` when a required field of the response is missing, or is null although the spec does not allow null.
- Find the cause in the log. In TypeScript, pass the error as `error` to `log` of the common code, and the log has the address, the status code and the causes. In Go, `Error()` has the address and the cause. In Kotlin and Java, look at the cause of the exception. It has the address and the reason when the connection failed, and the status code and the body when a response arrived. The query is left out of the logged address.
- `Error()` in Go has an internal address, so do not show it to customers. Use `Detail` for that. `message` in TypeScript has no address.

## When handling an event fails

The common code that receives events tries as many times as the AsyncAPI document says. If every attempt fails, it sends the received event with its headers to the dead letter topic and moves on to the next event.

| Log | Level | Meaning |
| --- | --- | --- |
| `Event handling failed` | Warning | One attempt failed. The log has the attempt number and the cause |
| `Event moved to the dead letter topic` | Error | Every attempt failed and the event went to the dead letter topic. The service does not handle it again |

- Both logs have `event_id`. Use it to collect the logs of one event, and to find the message with the same `ce_id` header in the dead letter topic.
- In Kotlin and Java, an error that always gives the same result, such as `ClassCastException`, goes to the dead letter topic at once without another attempt.
- Set alerts on the second log. With only the first log, a later attempt may have handled the event.
- The dead letter topic keeps messages for 3 days, so look into the cause within that time. `ojak` has no command that sends the messages of a dead letter topic again.
