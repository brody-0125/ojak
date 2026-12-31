# Code generation

[Reference](../README.md) / [한국어](generation.ko.md)

## Generating integration code

Each project lists the APIs and fields it uses in `ojak.yaml`. The list of subscribed events is read from AsyncAPI, and `events` lists only the fields used from those events.

```yaml
service: display
language: typescript
output: src/infrastructure/client
uses:
  catalog:
    apis:
      getProduct: [productId, name, description, imageUrl, "skus[].skuId", "skus[].price"]
  promotion:
    apis:
      quote: [discount]
events:
  commerce.catalog.product-changed.v1: [productId]
```

`uses` collects what a project needs from each service it calls: `apis`, `graphql` (the query files), `headers`, and the places `output`, `package` and `owned`. An API takes a field list, `all`, or a map with `fields`, `timeoutMs`, `attemptMs` and `attempts`. With `configuration: none`, `ojak` does not create the connection file and `ojak add` prints the code to add.

### Where the code goes

`output` is the default place for API clients. When a service splits its out modules, write a place for each called service under `uses`. Paths start at the folder of `ojak.yaml` and can point only inside the repository.

```yaml
service: order
language: kotlin
output: infrastructure/src/main/kotlin
package: commerce.order.infrastructure.client
eventsOutput: out-kafka/src/main
eventsPackage: commerce.order.infrastructure.kafka
uses:
  member:
    apis:
      getAddress: [recipient, phone]
  payment:
    output: out-payment/src/main/kotlin
    package: commerce.order.infrastructure.pg
    apis:
      createPayment: [paymentId]
```

| Entry | What it places | Default |
| --- | --- | --- |
| `output`, `package` | Source folder and package of all API clients. `package` is only for Kotlin and Java | Required, except in a Kotlin or Java service that calls no API |
| `uses.<service>.output`, `uses.<service>.package` | The API client of that service. For Rust, `package` is the crate name | The top-level `output` and `package`. The crate is `<service>_client` |
| `eventsOutput` | Event code. For Kotlin and Java, the folder that holds `kotlin` (or `java`), `proto` and `resources` | `src/main` of the module that holds `output` for Kotlin and Java, `<output>/events/generated` for TypeScript, `<output>/events` for Go and Rust |
| `eventsPackage` | Package of the event code. For Rust, the crate name. Not used with Go and TypeScript | `commerce.<service>.events`, `events` for Rust |
| `owned`, `uses.<service>.owned` | The connection file that sets addresses and authentication. Rust has no such file | See below |

- The structure under the folder you give is always the same. In the example, the payment client goes to `out-payment/src/main/kotlin/commerce/order/infrastructure/pg/payment/generated`, and the event types to `out-kafka/src/main/kotlin/commerce/order/infrastructure/kafka/generated`.
- A service with its own `output` gets its own connection file there, `PaymentClientConfiguration.kt` in Kotlin. A top-level `owned` collects all services in that one file, and `uses.<service>.owned` applies only to that service. A browser app shares one `http.ts`, so it takes only the top-level `owned`.
- `ojak check` fails if a place changed without regenerating. `ojak update` deletes the generated files at the old place and writes them at the new one. It never deletes or edits a connection file, which the project owns. When it creates a new connection file and the one given by the top-level settings still connects the same service, it names the service to remove there.
- The project adds the Gradle modules and the dependencies between them. The payment module needs the common package and `spring-boot-starter-web`.
- Events that a service publishes and events that it subscribes to go to the same place.

### Monorepos and multi-module projects

In a monorepo, each service or app keeps an `ojak.yaml` in its own folder. `ojak` finds these files at any depth. It does not look in `node_modules`, `vendor`, `build`, `target`, `dist`, folders that start with a dot, or other Git repositories inside this one. Writing the same `service` name in two files is an error. Run `ojak init` in the folder of each service. In a folder that groups several projects with npm, pnpm or yarn workspaces, `ojak init` stops and names them. To treat the whole folder as one service, give `--service`. Commands you run in a folder inside a service work on that service.

- For JVM applications, `ojak init` refuses to infer a target when multiple application modules are found in the current folder. Run it within the app's own folder or specify `--output` and `--package` when intentionally configuring the whole folder as one service. A selected app's existing sources may determine its package, but a blank sibling module cannot borrow a package from an arbitrary app. Explicitly set the package for that module. This uses conventional `src/main/java` and `src/main/kotlin` paths; custom source sets and composite-build metadata are not inferred. Edit the manifest to set the exact source path for such a layout. Re-running init preserves an existing manifest.
- If the generated code or the connection files of two projects would go to the same place, `ojak add` and `ojak update` stop before changing any file, and `ojak check` fails. To share one client between apps, give that package its own `ojak.yaml`. Several browser apps can share one `http.ts`.
- If a file at the target is not in `ojak.lock.json` and has no generated-code mark, `ojak` treats it as yours and stops instead of overwriting it.
- Go import paths come from the `go.mod` nearest to the generated folder. If a connection file uses code of another module that neither `go.mod` nor `go.work` lists, `ojak` prints the `go mod edit` command to run.
- A service name can contain `-`. The hyphen is left out in Kotlin, Java and Go package names (`gift-card` becomes `giftcard`), and is written as `_` in Protobuf packages and in the folders under `specs/proto` (`gift_card`). A name that is a keyword of the language gets a `_` at the end (`return_`).
- Crate names must be unique in a Cargo workspace. If two services call the same API, rename one crate with `uses.<service>.package`, and if both use events, with `eventsPackage`. `ojak` tells you when names clash.
- If the module of a service with its own `output` lacks the common package, `ojak` shows what to add to the build file of that module. For Rust it checks only the `Cargo.toml` of the service.
- When the code of a browser app goes to a package outside the app, set the top-level `owned` inside that package too. Otherwise the package imports `http.ts` from the app.

#### Explicit workspace topology

An optional root `ojak.workspace.yaml` describes applications and related build directories independently of the repository layout. Each app ID must match the `service` in its existing, discovered `ojak.yaml`.

```yaml
apps:
  checkout:
    manifest: apps/shop/ojak.yaml
  billing:
    manifest: backend/billing/api/ojak.yaml
    modules:
      - backend/billing/domain
    deploymentUnit: billing-api
libraries:
  shared-client: shared/client
buildOnly:
  conventions: build-logic
```

All paths refer to existing locations within the repository; use physical repository-relative paths. An explicit workspace must list every discovered local service manifest exactly once. Libraries and build-only directories without their own service manifest do not create services, and the same directory cannot be assigned to multiple entries. App IDs remain stable when their manifest moves.

Ojak validates this topology when loading a local catalog, before generating files. It does not change contract ownership, output paths, locks, or actual deployment records. The deployment unit is metadata, defaulting to the app ID. Existing repositories without the file behave as before. For `ojak update` and `ojak check`, a directory below one declared app or its modules selects that app. The repository root selects all apps. If the directory matches multiple apps, supply an app ID or `all`. From a shared, build-only or otherwise unassigned directory, `check` inspects all apps; `update` requires an explicit app ID or `all` to avoid changing unrelated locks. Explicit app IDs always take precedence. Other CLI commands and MCP tools still use their existing service selection (for example, `add_api` takes the app's service ID). Build-tool discovery, shared-client ownership and scoped deployment remain separate work.

If a service is named `all`, run `ojak update --local` or `ojak check` without a service argument in its manifest directory or a module that belongs only to that app. Only that service is selected. Passing `all` explicitly, as in `ojak check all`, selects every local service.

### Extension headers

```yaml
uses:
  payment:
    apis:
      createPayment: [paymentId]
    headers:
      X-Caller-Token:                      # a token signed with a salt
        sign: { account: order, saltEnv: PAYMENT_CALLER_SALT, expiresInSeconds: 300, message: "{account}:{expiresAt}", token: "{account}.{expiresAt}.{signature}" }
      X-Client-Channel: { value: batch }
```

| Kind | Where the value comes from |
| --- | --- |
| `env` | An environment variable, read when the service starts |
| `file` | A file, read again for every request |
| `value` | The text in `ojak.yaml`. Not allowed for a header that carries a credential in the spec (`securitySchemes`), including `Authorization` for `http`, `oauth2` and `openIdConnect` |
| `sign` | A token built from an account and a salt. The salt comes from `saltEnv` or `saltFile`, never from `ojak.yaml` |
| `provider` | A function that the service registers with `HeaderProviders.register` (Java, Kotlin), `RegisterHeaderProvider` (Go), `registerHeaderProvider` (Node) or `register_header_provider` (Rust). It receives the method and path |

- `sign` takes `algorithm` (`hmac-sha256` by default, `hmac-sha512`, `hmac-sha1`, `sha256`, `sha512`, `jwt-hs256`, `jwt-hs512`), `saltEncoding` (`text`, `hex`, `base64`), `encoding` (`hex`, `base64`, `base64url`), `expiresInSeconds`, `timeUnit`, `message`, `token` and, for JWT, `claims`. The defaults are assumptions, so match them to what the provider verifies. `sha256` and `sha512` sign without a key, so `message` must contain `{salt}` (for example `"{salt}{account}"`) and `saltEncoding` is `text`. When `token` contains `{account}`, `{issuedAt}` or `{expiresAt}`, `message` must contain it too. A salt that is not valid `hex` or `base64` stops the service at start. A header name that an API of the called service takes as a parameter cannot be used.
- A token that contains a time is built again for every request and retry.
- A service does not start if a variable, file or function is missing. Headers go only to the configured service, never across a redirect to another origin, and cannot replace `X-Service-Key`, `traceparent`, `Host`, `Content-Length` or `Content-Type`. Browser apps cannot use `headers`.

| File or folder | Content | Who edits |
| --- | --- | --- |
| `generated/` (the folder set by `eventsOutput` for Java events, `generated/` for Rust) | API clients, event types, topic names, consumer groups, retries, dead letter topics, compression | Only `ojak` |
| `ojak.lock.json` | Versions of the contracts used, hashes of generated files, the `ojak` version that generated the code | Only `ojak` |
| `ClientConfiguration.kt` (or `.java`), `clients.ts`, `clients.go` | Addresses and authentication. `ojak` creates them once and never overwrites them | The project |
| `platform/runtime` | Connections, timeouts and retries, error classification, tracing, Kafka retries | Platform owners |

- `ojak` generates only the selected APIs and their types. A change to an API you did not select does not change the generated code.
- If you select an API you are not approved for, `ojak add` generates no code and names the overlay file where you add yourself to `x-allowed-callers` in an MR.
- Commit everything `ojak` writes. If a pattern in `.gitignore`, such as `out/` or `generated/`, leaves out some of those files, `ojak update` names the pattern and its line, and `ojak check` fails.
- Everyone who works in a repository should use the same version of `ojak`. `ojak update` tells you if it replaced code that a newer `ojak` generated. Discard the changed files with Git, update `ojak`, and run it again. `ojak status` shows which version generated the code.
- `clients.ts` and `clients.go` use the address in the environment variable `<SERVICE>_URL`, such as `INVENTORY_URL`, if it is set, and read the service key from `SERVICE_KEY`. The service does not start without `SERVICE_KEY`. The mock server does not check the key, so any value works when you call only the mock server. `ojak mock --list` prints both variables with the addresses of the mock server. In Kotlin and Java, add the settings that `ojak add` prints to `application.yml`. In Rust, the connection code that `ojak add` shows reads both variables.
- When two branches each add an API, `ojak.yaml`, `ojak.lock.json` and the file for addresses and authentication conflict. Merge `ojak.yaml` and the address file by hand and keep both sides. For the lock file, take one side with `git checkout --ours <file>` and run `ojak update`, which rebuilds it from `ojak.yaml`.
- If `ojak add`, `ojak fields` or the MCP `add_api` cannot generate code, `ojak.yaml` is restored to what it was.
- A field list given to `ojak add` or the MCP `add_api` replaces the list already declared for that API. Both report the fields that are no longer declared.
- When a service is removed from `ojak.yaml`, `ojak update` deletes its generated files and prints how many. If a connection file that the project owns still connects the service, `ojak update` names that file. Remove the service from it yourself.
- `ojak check` fails if a generated file was edited by hand, or if `ojak.yaml` changed without regenerating. If there is a new spec version, or the `ojak` version that generated the code differs from the current one, it only reports it without failing. Check the installed version with `ojak --version`.
- The common code for Java and Kotlin, TypeScript and Go divides call errors into rejected, unavailable (no response) and protocol (a response that differs from the spec). The Rust terminal implements the same classification itself in `terminal/src/wms.rs`.
- API clients and event types are generated for Kotlin, Java, TypeScript, Go and Rust. Kotlin and Java share the same common code, and the common code also has Kafka connections and retries.
- Generated TypeScript runs directly on Node.js 22.18 or later, for example `node src/main.ts`, and compiles with `erasableSyntaxOnly` in `tsconfig.json`.
- The default TypeScript generator cannot preserve recursive collection aliases in response schemas (an array or map whose values recursively name the collection). Ojak reports the contract, operation, response and reference before generating code. Named recursive objects with ordinary properties are not blocked by this check. If the Orval fetch client suits your application, use `client: fetch` in `ojak.yaml`; self-referential array/map and mutual array/map fixtures compile in that path. The generated TypeScript types do not replace runtime JSON Schema validation.
- Generated Kotlin and Java code and the common package work with Spring Boot 3 and 4. With Spring Boot 4, add `spring-boot-starter-restclient` to call APIs and `spring-boot-starter-kafka` to use events. `ojak update` tells you which one is missing. The responses and events of other services are read with Jackson 2, and your own controllers keep the Jackson 3 of Spring Boot 4. To send traces, the service needs `spring-boot-starter-actuator` with 3 and `spring-boot-starter-opentelemetry` with 4. `ojak init` and `ojak update` warn about any other major version.
- Generated code does not stop a build that treats warnings as errors: strict options in `tsconfig.json`, `allWarningsAsErrors` in Kotlin, `cargo clippy --workspace -- -D warnings`. Your own calls to deprecated APIs still get warnings.
- A Spring Kafka listener chooses by its `@Payload` type: `ByteArray` (`byte[]`) receives the original bytes, and a generated event type receives the converted object. An event that cannot be read is retried as many times as the AsyncAPI document says, and the received bytes go to the dead letter topic unchanged.
- A response or event that lacks a required field, or has null in one that does not allow null, is not read. This also applies to nested objects. In Go, null for a required array or map is read as nil.
- When Java or Kotlin reads a response or event, a missing or null number or boolean fails validation instead of becoming 0 or false. An integer field rejects fractional values. Unknown enum values map to `unknown_default_open_api`. The runtime applies these settings to a copy of the service’s `ObjectMapper`.
- A Kotlin string runs `$name` and `${...}`. `ojak` generates no Kotlin code from a spec that has such a value in a default, enum or const.
- When a project subscribes to a new event, `ojak update` and `ojak add` print example code that receives it, in the language of the project. A project that receives its first event gets the whole example, including the connection. A project that already receives events gets only the handler to add. `ojak` does not write this code into your files. For a new event that the project publishes, they print code that sends it with the required headers.
- Package names and versions of the common code are set under `runtime` in `policy.yaml`. [Publish the common packages](runtime.md#publishing-the-common-packages) first. If a project lacks the package, `ojak add` and `ojak update` show the configuration to add.
- Generation rules for each language are one file per language in `lib/languages/`. To add a language, write a file and list it in `index.js`. If `ojak.yaml` names an unsupported language, `ojak` lists the available ones and stops.
- Go's `clients.go` is created in `clients/` next to the generated folder. To put it elsewhere, write the path under `owned` in `ojak.yaml`.
- To use Protobuf events in Node, add `@bufbuild/protobuf` to the project's `package.json`, and run `npm install` in `platform/` first.
- Node's `consume` fails type checking if a handler for any subscribed topic is missing.
