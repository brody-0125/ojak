# Architecture

[한국어](ARCHITECTURE.ko.md)

Ojak keeps the API and event contracts of services in a registry, generates integration code from them, and checks the impact of a change before it is deployed. Services do not call Ojak or the registry while they run.

Paths to services, specifications and infrastructure in this guide are relative to `examples/commerce/`. `platform/` paths start at the repository root.

## Components

```mermaid
flowchart LR
  subgraph repos["Service repositories"]
    specs["specs/ and ojak.yaml"]
    code["generated/ client and event code"]
  end
  subgraph tools["Ojak"]
    cli["ojak CLI"]
    mcp["ojak MCP server"]
    portal["Kkamagwi portal"]
  end
  subgraph platform["Platform services"]
    proxy1["Kkachi"] --> registry["Apicurio Registry"]
    mocks["Seopdari mock service"] --> db[("PostgreSQL")]
    kc["Keycloak"]
  end
  agent["Coding agent"] --> mcp
  specs --> cli
  cli --> code
  mcp --> core["Shared contract logic"]
  cli --> core
  core --> proxy1
  core --> mocks
  portal --> proxy1
  portal --> mocks
  cli -. login .-> kc
  proxy2["Kkachi with login"] --> portal
  proxy2 -. login .-> kc
  portal -. login .-> kc
  cli --> kafka[("Kafka topics and ACLs")]
```

| Component | Folder | Responsibility |
| --- | --- | --- |
| ojak CLI | `platform/lib`, `platform/main.js` | Register contracts, generate code, check impact, plan topics |
| ojak MCP server | `platform/lib/mcp.js` | Expose catalog and contract tools to coding agents locally or through a shared server |
| Portal server (Kkamagwi) | `platform/portal`, `platform/lib/portal-server.js` | Show the catalog as pages and as an API, call mock servers, run contract tests |
| Kkachi (authentication proxy) | `platform/kkachi` | Validate tokens for Apicurio and the shared MCP server. A separate instance handles portal sign-in. |
| Seopdari (mock service) | `platform/seopdari` | Validate tokens, serve mock responses and run contract tests using PostgreSQL for storage. |
| Runtime libraries | `platform/runtime` | Timeouts and retries, error classes, tracing, Kafka consumption for Java and Kotlin, Go, Rust, Node |
| Product adapters | `platform/lib/adapters` | Isolate calls to Apicurio, Seopdari, Keycloak and GitLab |

## Contract lifecycle

The [GitLab CI templates](../platform/ci/) support the workflow below. The [GitHub Actions workflow](../.github/workflows/ci.yml) tests this repository. See [distribution](distribution.md) for deployment prerequisites.

```mermaid
flowchart LR
  a["Edit the spec"] --> b["MR checks: lint, registry rules, impact"]
  b --> c["Merge: ojak publish and ojak mock"]
  c --> d["Consumers: ojak update"]
  d --> e["Deploy gate: can-i-deploy"]
  e --> f["record-deploy"]
```

1. The provider edits the spec. Extension fields go in an OpenAPI Overlay file next to it.
2. The merge request runs `ojak lint`, the compatibility rules of the registry and `ojak impact` against the versions recorded as deployed.
3. After the merge, CI registers the contract and loads examples into Seopdari.
4. A consumer lists the operations and fields it uses in `ojak.yaml`. `ojak update` generates code for those only.
5. CI runs `ojak can-i-deploy` against the target environment. With the default policy, blocking findings fail the production check. CI uses `ojak record-deploy` to record the rollout and the version that remains after it finishes.

For an API under review, `ojak propose` stores the draft in a separate registry group with separate mock endpoints. Consumers can try it with `ojak add --proposal`.

## Data and where it lives

| Data | Source of truth |
| --- | --- |
| Contracts | `specs/` in the provider repository. Published versions in Apicurio |
| What each service uses | `ojak.yaml` in the consumer repository |
| What is deployed | Deployment records in Apicurio |
| Platform rules | `platform/policy.yaml` |
| Users and roles | Keycloak (`platform/auth/realm.json` in the example) |

The portal server Kkamagwi reads the registry and `platform/catalog.yaml`, which holds service descriptions, contacts, domains and search synonyms. It keeps a copy in memory, compares it with the registry every 30 seconds, and has no database.

## Commerce example

The example has 17 services and 21 Kafka topics. It runs 11 service implementations. `catalog`, `member`, `cart`, `search`, `review` and `notification` are mock servers, and the payment gateway is a stub. A warehouse terminal simulator in Rust calls `wms`.

```mermaid
flowchart LR
  web["web, web-tracking"] --> gw["auth gateway (Go)"]
  gw --> bff["storefront-bff (Node)"]
  gw --> display["display (Node, GraphQL)"]
  bff --> order["order (Kotlin)"]
  bff --> others["member, search, cart, review, notification"]
  bff --> more["payment, point, claim, shipping, promotion, inventory"]
  display --> catalog["catalog, search, review, promotion, inventory"]
  order --> payment["payment (Kotlin)"]
  order --> stock["inventory (Rust), promotion and point (Go), member, catalog"]
  claim["claim (Kotlin)"] --> order
  claim --> wms["wms (Kotlin)"]
  wms --> order
  wms --> shipping["shipping (Go)"]
  shipping --> order
  terminal["warehouse terminal (Rust)"] --> gw
  gw --> wms
  settlement["settlement (Kotlin)"]
```

Services publish events through an outbox table and consume them from the shared Kafka cluster. `settlement` collects `order.completed` events and settles sellers every week without calling other services over REST. Each of the 11 implementations except `storefront-bff` has its own PostgreSQL database. `wms`, `inventory`, `shipping`, `display` and `storefront-bff` also use Redis. The topic list and the publishers and subscribers of each topic are in `specs/asyncapi/`.

Inside a service, `api` receives requests and events, `domain` holds the rules and declares ports, and `infrastructure` implements them. `storefront-bff` only relays calls and is organized by feature.

## Authentication and observability

Customers and warehouse terminals come in through one gateway (`auth/gateway`). Keycloak issues tokens in the `commerce` realm. The gateway verifies the token and forwards the member or device ID in a header. Services delegate login to the gateway (see [Authentication](commerce-example.md#authentication)). Staff tools use the separate `platform` realm for portal and CLI sign-in. CI uses service accounts with separate permissions (see [Login and permissions](../platform/docs/access.md#login-and-permissions)). Calls between example services use a placeholder `X-Service-Key`, which a real deployment has to replace with mTLS or a similar mechanism.

Traces (W3C `traceparent` on HTTP requests and events), logs and metrics go through Grafana Alloy to Tempo, Loki and Mimir.

## Limits

See [commerce simplifications](commerce-example.md#simplifications) and [compatibility rules](../platform/docs/compatibility.md#compatibility-rules) for limits on what Ojak checks.
