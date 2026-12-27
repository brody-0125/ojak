# Use cases

[한국어](use-cases.ko.md)

## Set up

| Use case | How | Result |
| --- | --- | --- |
| Set up a developer machine | `ojak login`, `ojak init` | Config file, agent rules and a pre-commit check are created |
| Set up a Spring, Go, Rust or Node service | `ojak init`, `ojak add` | The same commands generate client code in each language |
| Set up a React app | `ojak init`, `ojak add` | orval generates React Query hooks or fetch functions |
| Check contracts in GitLab CI | Include the shared templates in `.gitlab-ci.yml` | An MR that breaks another service fails |

## Integrate

| Use case | How | Result |
| --- | --- | --- |
| Replace handwritten calls with generated code | `ojak search "POST /skus/batch-get"` with the address in your code, then `ojak add` | Finds the API at that address and generates the client. Your existing CI file, MCP settings and commit hooks stay as they are, and `ojak init` prints the lines to add |
| Find and call another service | `ojak search`, `ojak add` | Client code and types appear in your project |
| Use an API that needs approval | An MR that adds your service to the provider spec | No code is generated until the MR is merged |
| Request and subscribe to an event topic | `ojak request`, `ojak lint`, `ojak topics` | Topic settings and per-service ACLs come from the spec |
| Develop without the other service | `ojak mock --list`, `ojak contract-test` | Addresses of mock servers that answer with spec examples; contract tests against the real service |
| Test a changed spec and its code before the merge | `ojak contract-test --local` | Tests the running service with the spec in this repository, without the mock server |
| Try code that receives events without the publishing service | `ojak send-event` | An event built from the examples in the contract goes to Kafka on this computer and runs your handler |
| Propose a new spec and build in parallel | `ojak propose`, `ojak add --proposal` | Deployment is blocked until the proposal is agreed and implemented |
| Declare the fields you use and timeouts | `ojak.yaml`, `ojak update` | Only declared fields are generated |

### Call the mock server from browser code

Browser code does not call the mock server directly. It goes through the proxy of the development server, because CORS blocks a direct call. In the React app, set `settings.baseUrl` in `src/api/http.ts` to `/api`, and start the development server with the mock server address from `ojak mock --list` in `API_URL`.

```js
// vite.config.js
export default {
  server: { proxy: { '/api': { target: process.env.API_URL, changeOrigin: true, rewrite: (path) => path.replace(/^\/api/, '') } } },
};
```

Whether to allow more browser origins is a decision for the person who maintains `origins` in `platform/auth`.

## Change

| Use case | How | Result |
| --- | --- | --- |
| Check a deployment | `ojak impact`, `ojak can-i-deploy` | Review affected services and deployment order. By default only production blocks incompatible changes. |
| See a type change under the same field name | `ojak impact` | REST, events and GraphQL: before and after types are listed |
| See a changed description or default value under the same type | `ojak impact` | Names the place and the services that use that field; does not block deployment |
| Find the APIs a feature needs | `ojak search --any`, `ojak show --caller` | Compares candidates and prints the command to run next |
| Prevent unreadable events and privacy leaks | `ojak lint` | Finds unsupported compression, unclassified personal data and long retention |
| Let a coding agent change a spec | `AGENTS.md`, `ojak mcp` | The agent is told to check affected services before committing |
| Check approvals on a proposal MR | The `ojak:approval` CI job | One owner each from provider and consumer must approve |
| Remove an old version safely | `ojak users`, `ojak can-i-deploy`, `ojak retire` | Blocked while any service or app still uses it |
| Shut down a service | `ojak users`, `ojak impact`, the CI jobs `ojak:publish` and `ojak:retire` | Blocked while a service still uses it, then removed from search and the portal |
| Generate a spec from server code | springdoc or utoipa, then `ojak impact` | A unit test fails if the committed spec is stale |

## Operate

| Use case | How | Result |
| --- | --- | --- |
| Find undeclared usage | `ojak usage` | Compares real traffic with declarations |
| Check live messages against contracts | `ojak data-contracts check` | Finds mismatched values and unmarked personal data |
| Give a shared agent access to contracts | Shared ojak MCP server | Read-only tools |

## What ojak does not detect

- A field whose behaviour changes while its structure, type, description, example and default value all stay the same. Catch it in review.
- Impact analysis cannot identify consumers missing from deployment records. A missing provider record produces a blocking finding for its consumer.
