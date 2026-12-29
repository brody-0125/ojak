# Seopdari (섶다리)

[한국어](README.ko.md)

A seopdari is a temporary bridge of brushwood and soil that is removed when its season ends. This mock server stands in until the real service is ready.

Seopdari serves mock responses and runs contract tests for Ojak. A separate PostgreSQL container stores mock specifications and test results.

Start `examples/commerce/tools/run-local.sh` from the repository root. Once the services are ready, run `examples/commerce/tools/run-mock.sh` in a second terminal from the same directory. Outside the example repository, `platform/local/up.sh <folder with specs>` starts it together with the other servers. `ojak` and the portal use `http://localhost:8586` by default. Set `MOCK_SERVER_URL` for another address. If the server at that address is not Seopdari, `ojak` stops with an error.

## What it does

- `/rest/<title>/<version>/...` answers with the examples in the spec, without login. A missing required parameter gets 400. The request body is not checked. To get an error response in the spec, send the header `Prefer: code=<status>`, such as `Prefer: code=404`. A status that the spec does not have gets 400 with the list of those it has.
- `/api/tests` sends example requests to a running service and checks the status, content type and body. Give a value for each parameter name in `parameterValues` to send it instead of the example. These values and the headers sent to the service are used for that test only and are not stored.
- `/api/mocks/<name>` registers a mock spec. It needs the `manager` role. The CI account that proposes can register only the specs of proposals.
- `/api/tests` with `runnerType: ASYNC_API_SCHEMA` tests an event contract. `testEndpoint` is `kafka://<the server's broker>/<topic>`, and the topic must be a channel of that AsyncAPI. The server reads the messages that arrive during the test and keeps none of their values in the result. Any account with the `user` role can run it, so in a real environment let this Kafka account read only the topics you want tested.
- `{{ uuid() }}`, `{{ now() }}`, `{{ timestamp() }}`, `{{ randomInt(1, 5) }}`, `{{ randomString(8) }}`, `{{ randomBoolean() }}` and `{{ randomValue(a, b) }}` in response and event examples are replaced. REST responses can also use request values such as `{{ request.params[name] }}`.
- `/api/services` and `/api/tests/...` serve the test history that the portal shows.

## gRPC, GraphQL and Kafka events

Upload the schema (proto3, GraphQL SDL or AsyncAPI 3) and then the examples (`kind: APIExamples`) to `POST /api/artifact/upload`. `acceptance/upload.mjs` shows how. A GraphQL SDL needs a `# mockId: <title> : <version>` line. `ojak mock` registers REST, GraphQL and JSON events; upload gRPC yourself.

- GraphQL: `/graphql/<title>/<version>`. In `APIExamples.operations`, qualify same-named query and mutation fields with their declared root type, such as `Query.status` and `Mutation.status` (or `ReadRoot.status` and `WriteRoot.status`). Keep the response `data` key as the bare field name. A unique bare example key still works; an explicit qualified key takes precedence. For a legacy ambiguous bare key, regenerate with `ojak mock` or split the authored examples by root. Requests with only an ambiguous bare example for the selected root get 400 instead of borrowing another root’s response.
- gRPC: port 9091 on the host, with unary calls.
- Events: every 3 seconds (or every `x-mock-frequency` seconds of an operation) each message example is published to `<title>-<version>-<operation>` on the Kafka of `KAFKA_BROKERS`. The server creates its mock topics and keeps messages for 10 minutes. `examples/commerce/tools/run-mock.sh` allows its Kafka account to write only `<service>events-` topics of `specs/asyncapi/`. Before you upload an AsyncAPI with another title, allow its prefix with `kafka-acls.sh`; otherwise the upload succeeds but nothing is published. It also lets each service account read the mock topics of the events that service subscribes to (`receive` in `specs/`). A subscriber gets mock messages only after you point its topic name at the mock topic. Run `examples/commerce/tools/run-mock.sh` again after changing what a service subscribes to.

[ACCEPTANCE.ko.md](ACCEPTANCE.ko.md) lists the acceptance criteria and how to run them.

## What it does not do

Contract tests other than REST and JSON events, Avro, bindings other than Kafka, and a screen of its own. `ojak contract-test` and the portal do not call the event test yet. Template values are not applied to GraphQL and gRPC responses.

## Image

Build the image from the repository root. The deployment manifest uses the same local image tag.

```sh
docker build -t commerce/seopdari:dev platform/seopdari
```

The runtime image is `gcr.io/distroless/nodejs22-debian13:nonroot`. It contains no shell, BusyBox or npm. The [GitLab CI scan job](../ci/scan.yml) checks the runtime base image and locked dependencies.

## Kubernetes

`platform/auth/k8s/seopdari.yaml` deploys one server. Each server publishes events on its own, so do not raise `replicas`. No events are published while `KAFKA_BROKERS` is empty. A `NetworkPolicy` blocks the gRPC port (9090).
