# MCP and frontend integration

[Reference](../README.md) / [한국어](agents.ko.md)

## Coding agents and MCP

`ojak` includes an MCP server. An agent finds contracts, checks impact and calls mock servers through the single ojak MCP. The MCP server of Apicurio is not connected separately.

| Tool | What it does | Local | Shared |
| --- | --- | --- | --- |
| `search_contracts` | Find APIs and events | Yes | Yes |
| `get_contract` | Read a whole spec or one API | Yes | Yes |
| `find_users` | Find the services and fields that use a contract | Yes | Yes |
| `compare_versions` | Compare two versions | Yes | Yes |
| `check_draft` | Check a draft, also of a new contract, against the registry rules and the `ojak lint` rules | Yes | Yes |
| `list_proposals` | List proposals | Yes | Yes |
| `call_mock` | Check params and body against the spec and call a mock server, also of a proposal. `status` picks an error response | Yes | Yes |
| `check_impact` | Check the impact of contracts changed in the working folder | Yes | |
| `can_i_deploy` | Check whether it is safe to deploy | Yes | |
| `add_api` | Add an API to `ojak.yaml` and generate code | Yes | |
| `update_api` | Generate the code of a service again, also from a proposal | Yes | |

For `call_mock`, use a flat `params` object when parameter names are unique, such as `{"orderId":"o-1"}`. If a name occurs in more than one supported location, group the string values by `path`, `query` and `header` instead. For example, to call `GET /items/{id}` with a separate query value:

```json
{"path":{"id":"item-1"},"query":{"id":"filter-2"}}
```

This object is the value of `params`, not the whole tool input. Omit optional values you do not want to send. Do not mix bare names and location maps. An ambiguous bare name or missing required input is reported before the mock is called. The mock still returns a response example from the spec, not data selected by the parameter values.

The request-body check supports the OpenAPI 3.0 schema rules and the supported assertions of the default OpenAPI 3.1 (JSON Schema 2020-12) dialect, including tuple positions and boolean schemas. This is a development aid, not a general schema validator: unsupported dialects or schemas that cannot be compiled are not checked, and regular-expression patterns are omitted.

On a developer computer the agent runs `ojak mcp`. `ojak init` creates the configuration below. Existing configuration files are not changed; you are told about them.

```json
{ "mcpServers": { "ojak": { "command": "ojak", "args": ["mcp"] } } }
```

```toml
[mcp_servers.ojak]
command = "ojak"
args = ["mcp"]
default_tools_approval_mode = "writes"
```

A shared agent without a repository connects to `http://localhost:8770/mcp`. Run the shared server with the command below. Run `npm install` in `platform/` first.

```sh
docker compose -f docker-compose.infra.yml --profile mock --profile mcp up -d
```

- The shared server is also behind Kkachi, the authentication proxy. The agent must send a token from Keycloak, and the shared server reads the registry with the read-only account `ojak-mcp`.
- The MCP OAuth flow, in which the agent obtains the token itself, is not implemented. Whoever runs the agent gets the token and puts it in the header.
- `check_draft` accepts up to 200,000 characters. The shared server checks drafts in a separate thread and keeps answering other requests meanwhile. One check is limited to 20 s and 256 MB, with at most 1 at a time per user and 2 per server. The values are in `lib/draft-worker.js`, and the container memory limit is 1 GB.
- For each tool call the shared server writes one JSON line to standard output with the user, tool name, contract ID, success and duration. Search words and draft content are not logged. Kkachi reads the user name from the token, passes it in the `X-Ojak-User` header, and removes a header of the same name sent by the client.
- There are no Kubernetes settings for the shared server. It was checked only with compose.
- Arguments a tool does not have are refused, not ignored, and the usable arguments are listed.
- The `_meta` of an error result holds `ojak/code` and `ojak/retryable`. The code is one of `INVALID_INPUT`, `NOT_FOUND`, `AUTH_REQUIRED`, `FORBIDDEN`, `CONFLICT`, `BUSY`, `UPSTREAM_UNAVAILABLE`, `UPSTREAM_ERROR` and `INTERNAL`. While the shared server is checking another draft, `check_draft` returns `BUSY` with the seconds to wait in `ojak/retryAfterSeconds`. The shared server does not send the content of unexpected errors. The original error text from a product stays in the server log; set `OJAK_DEBUG=1` to see it from a command. Arguments that do not match the input schema are refused by the MCP SDK before the tool runs, so those results have no `ojak/code`.
- If no contract contains every word, `search_contracts` returns contracts that match some words and adds `partial: true`.
- Tool behavior was tested with an MCP client library. With Claude Code 2.1.358, only the connection was checked with `claude mcp list`. It has not been connected to Codex.

## API code for front-end apps

`frontend/` is an example monorepo whose apps work differently. `client` in the app's `ojak.yaml` selects the style.

| `client` | What is generated | Example |
| --- | --- | --- |
| `react-query` | TanStack Query hooks and fetch functions | `frontend/apps/web` |
| `fetch` | fetch functions only | `frontend/apps/web-tracking` |

- Projects with `client` are generated with orval instead of OpenAPI Generator. `ojak add`, `ojak update`, `ojak check` and `ojak impact` work as in server projects.
- Addresses, login tokens, timeouts and error handling are set in `http.ts`, which the project owns. The two example apps share `frontend/packages/http`.
- `ojak add` refuses an internal API that needs a service key, because a browser cannot hold one.
- GraphQL has no place in the spec for callers, so the portal finds them, and the fields they select, in the query files named in each `ojak.yaml`.
- GraphQL call code is not generated. `ojak check` checks that the query files fit the schema, and `ojak impact` checks how a schema change affects them. When no file matches the `graphql` path in `ojak.yaml`, `ojak check` fails. A fragment that several queries share can be in its own file. To save the schema for a generator of your own, run `ojak pull display-graphql schema.graphql`. `ojak users display-graphql page --fields 'sections[].heading'` finds the services whose deployed queries select a field.
- Required headers of a spec, such as `Idempotency-Key`, are function arguments. Leaving one out fails type checking.

Test with `cd frontend && npm install && npm run check && npm test`.
