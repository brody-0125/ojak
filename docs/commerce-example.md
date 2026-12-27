# Commerce MSA example

[한국어](commerce-example.ko.md)

This example models a store that sells its own products and goods from marketplace sellers. It connects 17 services through HTTP and 21 Kafka topics. Spring (Kotlin), Node.js, Go and Rust services use Ojak for contract checks. A Rust terminal calls the warehouse management system (WMS) over REST.

## Run

For the platform alone, follow the [Ojak quick start](../README.md#quick-start). Stop that stack before running the commerce example. Use the sample credentials only on a local machine.

Install Bash, curl, Docker with Compose v2 supporting `include`, Node.js 22.23.4 or later, npm, JDK 21, Go 1.27.5 or later and Rust with Cargo. The Spring project includes a Gradle wrapper. Run the following commands from the repository root.

```sh
bash examples/commerce/tools/prepare-workspace.sh
cd examples/commerce
tools/run-local.sh
```

The script starts infrastructure, builds and starts 11 services, the gateway and commerce mocks, and records the local deployment as `prod`. Wait for `Ready`. In another terminal, start from the repository root and run the 30 scenarios against a fresh database.

```sh
cd examples/commerce/e2e
npm ci
npm run seed
npm test
```

Run the remaining commands from `examples/commerce/`. To start Seopdari for platform contract tests, run `tools/run-mock.sh` after the services are ready. The commerce mocks in `mocks/` run separately. To reduce each delivery step from 10 seconds to one, start the example with `CARRIER_STEP=1s tools/run-local.sh`.

Press Ctrl+C in the first terminal to stop the service processes. Run `docker compose -f docker-compose.infra.yml --profile '*' down` to stop the containers. Adding `-v` deletes the project volumes and their data. Back up anything you need before resetting the databases. The example provides no schema migrations.

In `terminal/`, run `cargo run -- manual` for interactive commands, `cargo run -- auto` for automatic processing or `cargo run -- auto --offline` to simulate a lost connection.

## Layout

| Folder | Content |
| --- | --- |
| `specs/` | Source of truth for contracts. 16 OpenAPI files with 12 overlays for extension fields, 16 AsyncAPI, 1 GraphQL, 16 JSON Schema and 5 Protobuf files |
| `services/spring` | order, payment, wms, claim, settlement |
| `services/inventory` | Rust |
| `services/shipping`, `services/point`, `services/promotion` | Go |
| `services/display`, `services/storefront-bff` | Node |
| `auth/` | Keycloak realm for customers and terminals `realm.json`, common authentication gateway `gateway` (Go) |
| `terminal/` | Rust terminal simulator |
| `mocks/` | Mock servers for 6 services that are not implemented and for the payment gateway. They answer by reading OpenAPI |
| `frontend/` | 2 React apps that use code generated with orval |
| `platform/` | Link to `../../platform` for the CLI, Kkachi, Kkamagwi, Seopdari and runtime libraries. See [distribution](distribution.md). |
| `conflicts/` | 8 patches that cause contract conflicts |
| `e2e/` | Scenarios that call the running services and check that responses and events match `specs/` |
| `AGENTS.md`, `CLAUDE.md`, `.mcp.json`, `.codex/`, `.githooks/` | Repository root files for agent instructions, MCP configuration and pre-commit checks |
| `tools/` | Run everything, CI checks, split into repositories |

| Service | Port |
| --- | --- |
| authentication gateway | 8000 |
| storefront-bff | 8080 |
| display | 8081 |
| order | 8082 |
| payment | 8083 |
| wms | 8084 |
| inventory | 8085 |
| shipping | 8086 |
| promotion | 8095 |
| point | 8097 |
| claim | 8098 |
| settlement | 8100 |
| Apicurio Registry | 8070 |
| Commerce mocks and payment gateway stub | 8090–8094, 8096, 8099 |
| Grafana | 3000 |
| Kkamagwi portal (optional) | 3100 |
| Keycloak | 8180 |
| Seopdari (`platform/seopdari`, optional) | 8586 |
| Shared MCP server (optional) | 8770 |

The authentication proxy exposes the ports for Apicurio and the shared MCP server. Seopdari validates tokens directly.

Servers other than storefront-bff use a hexagonal structure split into `api`, `domain` and `infrastructure`. Spring and Rust keep the dependency direction with module dependencies, and Go and Node with tests that check imports. storefront-bff is split only into folders by feature.

The Spring services are written in Kotlin, following the [Kotlin coding conventions](https://kotlinlang.org/docs/coding-conventions.html), and access their databases with jOOQ. jOOQ table code is generated from `schema.sql` at build time. `services/spring/architecture-contract` holds the structure rules as Konsist tests.

- An in port is one interface with one method, named `{Resource}{Verb}QueryIn` or `CommandIn`, and implemented by `{Resource}{Verb}InPortAdapter`.
- An out port is named `{Resource}{Verb}Port` and implemented by `{Resource}{Verb}OutPortAdapter`. One class implements one port.
- In port implementations do not use `@Transactional`. They set the transaction boundary with `TransactionRunPort`, so business data and the outbox are saved together.
- No JDBC or JPA.

A service runs the rules by extending `ArchitectureContractTest` in its tests. From `services/spring`, run `./gradlew test` to check the rules and `./gradlew koverHtmlReport` to report coverage excluding generated code.

## Authentication

Requests from customers and terminals pass through the common authentication gateway in `auth/gateway`. The `commerce` realm in Keycloak issues the tokens and the gateway checks them. Services do not handle logins or token signatures.

| Request | Gateway address | Receiving service | Token |
| --- | --- | --- | --- |
| Customer | `http://localhost:8000/storefront/api/v1` | storefront-bff | Customer token from a login with authorization code and PKCE |
| Terminal | `http://localhost:8000/wms/api/v1` | wms | Terminal token returned by `POST /device-sessions` |
| Screen queries | `http://localhost:8000/display/graphql` | display | Not needed |

- If the gateway cannot fetch the public keys of the authentication server, it answers 503 instead of 401, so that clients do not throw away their login.
- The gateway checks the signature, issuer, expiry and audience (`aud`) of the token. It then removes the token and sends the request to the service with `X-Member-Id` or `X-Device-Id` and its own service key. Headers of the same names sent by the client are removed.
- APIs that can be called without a login are listed under `public` in `auth/gateway/config.yaml`. Any other API is rejected with 401 when the token is missing, and an unregistered path with 404.
- All APIs of storefront-bff and the terminal APIs of the WMS accept only requests that carry the service key of the gateway. Requests sent directly to the service address are rejected.
- Calls between services do not pass through the gateway and are authenticated with service keys. If the gateway stops, work that continues between services, such as payment confirmation and shipping, goes on.
- The member service receives sign-ups, and Keycloak stores the account and password. A terminal logs in with its ID and key, which the WMS sends to Keycloak to get a token. The WMS stores one worker per terminal, so when another worker logs in on the same terminal, they replace the previous one. From then on, requests sent with the token of the previous worker are also recorded as work of the new worker.
- Staff tools use the `platform` realm. Users, signing keys and login policies are managed separately in each realm. The example keeps both in one Keycloak server. To split the servers, change the places that hold the issuer address, such as the gateway configuration and `AUTH_TOKEN_URL` of the WMS.

Keycloak reads `auth/realm.json` only when its container is first created. After editing the file, recreate it with `docker compose -f docker-compose.infra.yml up -d --force-recreate keycloak`. Accounts created by sign-up are lost.

## The Ojak integration platform

Contract registration, code generation, pre-deployment checks, topic management and the portal are in `platform/`. See the [platform reference](../platform/README.md) and [use cases](../platform/docs/use-cases.md). Run the contract checks below with Kafka and the registry online.

```sh
tools/ci.sh
node platform/ojak.js --help
```

`ojak` generates integration code from registered contracts and puts it only in `generated/`. Regenerate this folder with `ojak update`. Addresses are in the `ClientConfiguration` or `clients` files owned by the project. `ojak` decides timeouts and retries from the specs and shared defaults.

The example follows three code generation conventions.

- An API that uses both 200 and 204 is hard to tell apart in generated code. So the WMS `claim-next` now always answers 200.
- The generated TypeScript code does not run with Node's type stripping alone, so it runs with `tsx`.
- The Protobuf parser of AsyncAPI accepts only one top-level message per file, so each event has its own file.

## Exceptions in payment and cancellation

- If no approval response arrives from the payment gateway, the payment stays `CONFIRMING`. After 10 seconds the payment service asks the gateway for the result and settles the payment. If there is still no approval record after 1 minute, it is treated as not approved.
- A refund is stored in the database first and then sent to the gateway. If the gateway fails, it is sent again at growing intervals until it succeeds.
- Once a day the gateway's transaction list is compared with the payment records, and differing transactions are kept in the `pg_mismatch` table. `tools/run-local.sh` compares every 5 seconds.
- If some products are out of stock, only those are cancelled and refunded and the rest are shipped. The share of the discount applied to the product, in proportion to the cancelled quantity, is subtracted from the refund. The delivery fee is not refunded.
- Partial cancellation cannot be expressed with `order.cancelled.v1`, so `v2` was added. The order service sends a full cancellation to both topics and a partial one only to `v2`. All subscribers in the example have moved to `v2`.

## Coupons, points and returns

- An order reserves coupons and points for 20 minutes, and the reservation becomes use when payment completes. If an order breaks off midway, the reservation expires by itself. Sending the same order again reuses the reservation.
- Calculating with an already used coupon gives a discount of 0. Whether another order reserved the coupon is checked at ordering, and if it cannot be used, the order is rejected with `COUPON_UNAVAILABLE`.
- For cancellation, `claim` first blocks shipment at the warehouse and then cancels the order. If picking has started, it is rejected with `PICKING_STARTED`. If the two services do not answer, the claim is accepted as `REQUESTED` and processed every 5 seconds.
- Returns can be requested after delivery and before purchase confirmation. Only the quantity accepted at inspection is refunded. The discount of the product is subtracted in proportion to the returned quantity. Card payments are refunded first and the rest in points.
- A full cancellation returns the coupons. Partial cancellations and returns do not.
- Confirmation and cancellation use different topics, so their order can change. The coupon and point services do not spend coupons or points on a late confirmation even if the cancellation arrived first.

## Coupon stacking and cost sharing

The discount method and target of a coupon are set in its issuing terms (campaign). An operator registers terms with `PUT /campaigns/{campaignId}` and issues coupons to members with `POST /campaigns/{campaignId}/coupons`. To change a discount, register new terms under a new ID.

| Item | Rule |
| --- | --- |
| First coupon (`FIRST`) | Applies to the sale amount. Up to one per product, and several per order if their targets do not overlap. |
| Second coupon (`SECOND`) | Applies to the amount after the first discount. Up to one per order. The 3,000 won sign-up coupon is a second coupon. |
| Coupons that cannot be combined | A product with a first coupon whose `combinable` is `false` is excluded from the second coupon. If the second coupon is `false`, it applies only to products without a first coupon. |
| Discount method | Fixed (`AMOUNT`) or percentage (`RATE`). A percentage has a maximum discount. |
| Target | One of all, products, sellers, a product group or a seller group. Groups are registered with `PUT /target-groups/{groupId}` and apply to the products or sellers in the group at ordering. |
| Minimum amount | Compared with the sum of the target products only. |
| Cost share | Ratio borne by the platform and the seller, adding up to 100. The platform bears the whole discount of directly purchased products. |

- Discounts are split over the target products in proportion to amount and stored in the order. Cancellation, returns and settlement all use these values.
- If first coupons overlap on a product or there are two second coupons, the order is rejected with `COUPON_NOT_COMBINABLE`. A coupon that gives no discount triggers `COUPON_NOT_APPLICABLE`.
- If a group changes between the quote and the reservation so that the discount differs, the order is rejected with `QUOTE_CHANGED`.
- The amount borne by the seller is only in the coupon reservation response and the `order.completed` event. Responses that reach customer screens do not include it.

## Weekly seller settlement

`settlement` collects marketplace sales from `order.completed` events. Every day at 3 a.m. Korea time it settles the last finished week. A settlement week runs from Monday to Sunday and is decided by the time of purchase confirmation.

```text
fee = (sale amount - seller-borne discount) × fee rate, rounded down to the won
payout = sale amount - seller-borne discount - fee
```

- Discounts borne by the platform are not subtracted from the payout. The payment date is the Friday after the settlement week.
- There is one statement per seller per week. Running the batch again handles only sellers without a statement, so a seller that failed on Monday is settled the next day. To run it by hand, call `POST /settlement-runs`.
- Sales that arrive after a statement is made go into the next statement and are marked `carriedOver`.
- If there is no fee rate for the day of purchase confirmation, the sale is not settled and is reported as `waitingForTerms`. Register fee rates with `PUT /sellers/{sellerId}/terms/{effectiveFrom}`. A rate applied to an already settled sale cannot change.
- A confirmed order cannot be returned, so there is no handling to take back a paid amount.

## Distributed tracing

The W3C `traceparent` header is passed on HTTP requests and events. A service stores the header value when it saves an event to the outbox and adds it when publishing, so the trace continues even if publishing is delayed. From order to delivery, the services of four languages share one trace ID, visible in Grafana at http://localhost:3000.

## Observability

Metrics are stored in Mimir, logs in Loki and traces in Tempo, and Grafana is the single screen. Alloy receives traces (OTLP) and log files of the services and forwards them. Tempo computes request counts and response times from traces and writes them to Mimir. Find errors on the "서비스 상태" (service status) dashboard in Grafana and press "추적 보기" (view trace) on an error log to open the trace of that request. The settings are in `observability/`.

Work started by scheduled jobs, such as payment expiry or delivery steps, gets a new trace ID. The Rust terminal sends no header, so traces of terminal requests start at the WMS.

## Simplifications

- Service credentials are `X-Service-Key: temp-<service>-key`, and the key of a terminal is `temp-<terminal ID>`. Servers check only the format of the service key, so a caller who knows the format can also make the key of the gateway. In a real environment, authenticate services with mTLS and terminals with device certificates, and open service ports only to the gateway and other services. Do not expose it outside in this state.
- Mock servers publish no events and, except for the payment gateway, keep no state. `e2e/` publishes the product change and member sign-up events instead.
- Coupon terms and seller fee rates are registered only through operator APIs. There are no operator screens. Points of 1% of the paid amount are earned at purchase confirmation. Amounts refunded by returns earn none.
- Returns are approved as soon as requested. There is no screen for staff to review them.
- Node, Go and Rust send only the spans of incoming HTTP requests to tracing. To see calls to other services or databases, apply the OpenTelemetry SDK.
- Each service has its own Kafka account, but the password is `temp-<service>-kafka`, and the default setup does not encrypt traffic. See [Kafka configuration](../platform/docs/events.md) for TLS and SCRAM.
- Services do not start without the `SERVICE_KEY` (for calling other services) and `KAFKA_PASSWORD` environment variables. `tools/run-local.sh` sets development values.
- The registry is used only to register and check contracts. Services do not call it at run time.
- Apicurio, Seopdari and the portal use Keycloak. Grafana allows anonymous access in this example.
- The gateway and Keycloak have been run over HTTP only. There is no rate limiting, and there are no Kubernetes manifests for them.
- One shipment is one box, and each product has one storage location.
- `NEEDS_REVIEW` scans stay in the WMS `scan` table. There is no review screen.
- Statements include no VAT or delivery fees. There is no money transfer to sellers and no tax invoice.
- No Docker images per service are built.
