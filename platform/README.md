# Ojak integration platform

[한국어](README.ko.md). Step-by-step usage is in [Use cases](docs/use-cases.md).

The command line tool `ojak` registers contracts, generates integration code, checks changes before deployment and manages topics. The source of truth for contracts is `specs/`. Registered contracts and deployment records are stored in Apicurio Registry. Services do not call the registry at run time.

Install the CLI with `(cd platform && npm ci && npm link)`. To build a local archive, run `(cd platform && npm pack)`.

The examples below use `examples/commerce/` as the working directory for `ojak` commands. Run shell scripts beginning with `examples/` or `platform/` from the repository root.

## Guides

- [Setup and configuration](docs/setup.md)
- [Contract specifications](docs/specifications.md)
- [Contract lifecycle](docs/lifecycle.md)
- [Code generation](docs/generation.md)
- [Runtime packages and failure handling](docs/runtime.md)
- [MCP and frontend integration](docs/agents.md)
- [CI and interoperability](docs/ci.md)
- [Events and data contracts](docs/events.md)
- [Authentication and mock servers](docs/access.md)
- [Portal operations](docs/portal.md)
- [Registry and compatibility](docs/compatibility.md)
- [Local verification](docs/testing.md)

## Tasks and commands

| Task | Command |
| --- | --- |
| Log in for the first time, or after the login expires | `ojak login`. If you cannot use a browser on this computer, `ojak login --device`. The example accounts are listed under [Login and permissions](docs/access.md#login-and-permissions) |
| Set up ojak in a project | `ojak init` in the project folder |
| Check the login, the servers and the project setup | `ojak status` |
| Update the agent rules and the commit hook after you update ojak | `ojak init --refresh` |
| Find APIs and events of other services | `ojak search 주문 취소`, `ojak show order-openapi cancelOrder` |
| See what changed since your code was generated | `ojak diff order-api` in the project folder |
| Compare two versions of a contract | `ojak diff order-openapi --from 1 --to 2` |
| Find the services and fields that use a contract | `ojak users commerce.order.confirmed.v1`. To see who reads one field before you remove it, `ojak users order-api getOrder --fields 'lines[].unitPrice'` |
| Propose a new spec | `ojak propose related-products --url <MR address>` |
| Start developing against a proposed spec | `ojak add catalog-api --proposal related-products --operations getRelatedProducts` |
| Connect to an API of another service | `ojak add catalog-api --service order --operations getProduct` |
| Declare the fields you use | `ojak fields catalog-api getProduct --only name,skus[].price` |
| Subscribe to an event | `ojak request subscribe commerce.order.completed.v1 --service shipping --purpose "reason"`. A service that uses events for the first time also gives its owner team, such as `--team 전시팀`. In the folder of the service you can leave out `--service`. Then `ojak update` generates the types and prints example code that receives the event. To stop receiving it, remove its `receive` operation from `specs/asyncapi/<service>.yaml` and its entry from `events` in `ojak.yaml`, then run `ojak update` |
| Request a new topic | `ojak request topic commerce.order.address-changed.v1 --service order --format json --key orderId --purpose "purpose"` |
| Regenerate integration code for a new contract version | `ojak update <service>` |
| Check an MR that changes specs | `examples/commerce/tools/ci.sh` |
| Check whether it is safe to deploy now | `ojak can-i-deploy order --env prod` |
| Record a deployed version | `ojak record-deploy order --env prod --revision <commit>` |
| Remove an old version that no longer runs from the records | `ojak retire terminal --env prod --revision 1.0` |
| Run only the servers, without the example | `platform/local/up.sh <folder with specs>`. See [Running the servers for development](docs/setup.md#running-the-servers-for-development) |
| Prepare mock servers from specs | `examples/commerce/tools/run-mock.sh`. Outside the example repository, `platform/local/mock.sh <folder with specs>`. After you change and register a spec, `ojak mock` |
| Find the mock server addresses for the services you call | `ojak mock --list` in the project folder |
| Get an error response from the mock server | Send the header `Prefer: code=404` with the request. The status code must be in the spec |
| Send an example event to code that receives it | `ojak send-event commerce.order.completed.v1`. To change the values, `--data event.json`. It sends only to Kafka on this computer |
| Test that a running service answers according to its spec | `ojak contract-test inventory --endpoint http://localhost:8085/api/v1`. It sends read requests only. To test an API that changes data, name it with `--operations`. Give the service key in the `OJAK_SERVICE_KEY` environment variable. Without it, the development key in `policy.yaml` is used. For APIs that only a logged-in customer can call, see [Contract tests for APIs that need a token](#contract-tests-for-apis-that-need-a-token) |
| Find undeclared usage | `ojak usage --lookback 1h` |
| Compare real messages with contracts | `ojak data-contracts check` |
| Connect a coding agent | Use the MCP configuration that `ojak init` creates |
| Build the portal | `npm install` in `platform`, then `cd portal && npm install && npm run build` |
| Open the portal with login | After building it, `docker compose -f docker-compose.infra.yml --profile portal up -d kkamagwi-kkachi` in the repository root, then open http://localhost:3100. The first start takes about 15 seconds. After another build, run `docker compose -f docker-compose.infra.yml --profile portal restart kkamagwi` |
| Open the portal without login, to work on its screens | `ojak portal` after building it. It uses the same port, so stop the container first or add `--port 3101` |

The search words in the example are Korean because the example specs are written in Korean, and the team names come from `policy.yaml`. In a project folder you can leave out `--service`. Run `ojak <command> --help` for the arguments and options of each command. If you give an option that does not exist or a wrong value, the command stops without running. If the registry, Keycloak or the mock server does not answer within 30 seconds, `ojak` says which server it is and stops. Change this time with `OJAK_HTTP_TIMEOUT_MS`.

### Contract tests for APIs that need a token

When the `security` of the spec requires a token, `ojak contract-test` sends the token of a test account. storefront-bff accepts requests from the gateway only, so give the gateway address in `--endpoint`.

```sh
export OJAK_TEST_CUSTOMER_SECRET=contract-test-temp-secret   # Development value of the example
node platform/ojak.js contract-test storefront-bff --endpoint http://localhost:8000/storefront/api/v1 --with orderId=<order ID>
```

- With an issuer and a client under `contractTest.tokens` in `policy.yaml`, a new token is requested on every run. The name on the left is the security scheme in the spec. The `contract-test` client of the example can only get tokens for one test member.
- To give a token yourself, set the `OJAK_BEARER_TOKEN` environment variable. It is used when both are set. There is no option that takes the value, so that the token does not stay in the shell history.
- If a token is needed and there is no way to get one, the test does not start and the APIs are listed. The token is sent only to the APIs that need it and is not printed.
- The mock server does not store the headers it sends in a contract test. Use an account made for testing and short-lived tokens. Tokens in the example expire after 30 minutes.
- The order must belong to the test member. `node e2e/demo.js order` places an order and prints its ID.
- The values of `--with` go only into the requests of that test. The examples that the mock server answers with do not change. A parameter you leave out gets the value in `contractTest.values` of `policy.yaml` or the example in the spec. In the portal, fill in `Values to send`.
- On the contract test screen of the portal, enter the token in the input field. The browser does not store it.

### Finding the API for a feature

To plan a feature, search for everything it needs at once. Give one `--any` for each need, with synonyms separated by commas.

```sh
ojak search --any 재고,stock --any 푸시,push --caller order
```

The result lists up to 8 candidates for each need, then describes each API once with its summary, required inputs, response fields and whether it is implemented. Field names, field descriptions and contract titles are searched too. For OpenAPI parameters, required inputs and searchable descriptions reflect the effective operation declarations, including overrides of shared path parameters. Optional request bodies contribute no required inputs; for a required body, only fields required by every declared media type are listed. An entry of `body` alone means a body is required but no individual field is universally required. Optional and media-specific fields remain searchable. With `--caller`, each candidate says whether that service already uses it, needs permission, or cannot call it because a browser app needs a BFF. Use `--offset` to read the rest of a group, and `--outline` to list the name and summary of every API and event.

`ojak show <contract> <operation> --caller <service> --fields 'items[].imageUrl'` also prints the next step. When the API can be added, it prints an `ojak add` command that keeps the fields already declared in `ojak.yaml`. When it cannot, it says what to do instead: ask the owner team for permission, build a BFF, subscribe to the event, or run `ojak init` first.

Through MCP, `search_contracts` takes the same conditions (`anyOf`, `caller`, `offset`, `outline`), and `get_contract` reads several APIs at once with `items`. The `plan_feature` prompt and the `AGENTS.md` that `ojak init` creates give the agent the same steps, verdicts and selection criteria, taken from `init/procedure.md`.

### Meaning changes

`ojak impact`, `check_impact`, `check_draft` and `compare_versions` also report `meaningChanges`: descriptions, examples, default values and `deprecated` marks that changed while the types did not, with the services that use those places. `ojak` does not judge them, so they change neither the verdict nor the exit code. An agent can judge them (MCP prompt `review_meaning`) and `ojak impact --judgments <file>` shows the judgments after checking that each has the required evidence. After a merge, `ojak diff <contract> --from <version> --caller <service>` shows what changed in the fields that service uses. The `ojak:impact` CI job also keeps the result as the `ojak-impact.json` artifact. For OpenAPI parameters, the comparison uses the effective declaration for each operation, including overrides of path-level parameters.

### APIs and fields that will be removed

When you plan to remove an API or a field, first write `deprecated: true` on it in the spec (`[deprecated = true]` in Protobuf, `@deprecated` in GraphQL) and name the replacement in its description. Consumers then see it in these places. None of them fails.

| Command | What it shows |
| --- | --- |
| `ojak search`, `ojak show` | `[deprecated]` beside the API. Among equally good matches, it comes last |
| `ojak add`, MCP `add_api` | The deprecated API and fields that you have just declared |
| `ojak check` | The deprecated APIs and fields that the service uses |
| `ojak impact` | The services that use what you have just marked, under `meaningChanges` |

To remove it, follow these steps.

1. Check that nobody uses it any more with `ojak users <contract> <API> --fields <fields>`.
2. Remove it from the spec and run `ojak impact`. Even when no deployed service breaks, the registry refuses the change, because its compatibility rules do not know who uses what. The result then shows the command for the next step.
3. A platform owner runs that command, `ojak publish --allow-breaking <contract> --reason <text>`, on the branch of the MR right before the merge. The `ojak:impact` job passes when you run it again, and you can merge. If another MR of the same repository is merged in between, its pipeline publishes the earlier spec again, so repeat this step.

`ojak add` and `ojak check` do not report request fields and query parameters, because `ojak.yaml` does not say which of them a service sends.
