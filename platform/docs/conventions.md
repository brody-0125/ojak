# Interface conventions

[한국어](conventions.ko.md)

These rules apply to the commands, the MCP tools and the JSON they return. `test/conventions.test.js` checks them. Read this page before you add a command, an option or a tool.

## Commands

- A command that reads and a command that writes are separate. A flag that only shows information says so in its help, such as `ojak mock --list`.
- Results go to standard output. Errors and notes that are not part of the result go to standard error.
- An unknown option, a repeated option or an extra argument stops the command before it does anything.
- Inside a project folder, `--service` and the `[service]` argument default to the service of that folder.

| Exit code | Meaning |
| --- | --- |
| 0 | Success |
| 1 | The check ran and found a problem |
| 2 | The command could not run: wrong input, no login, no connection |
| 75 | Skipped because the default branch has a newer commit |

## Names of options and arguments

The same name has the same meaning in every command and tool.

| Name | Meaning | Where |
| --- | --- | --- |
| `<contract>`, `id` | A contract. Commands also take `order-api` for `order-openapi` | Commands, MCP |
| `<operationId>`, `operation`, `operations` | APIs of a contract | Commands, MCP |
| `service` | The service to work on: yours when code is generated, or the one to deploy | Commands, MCP |
| `caller` | The service that uses the contract of another service | Commands, MCP |
| `owner` | The service that provides the contract | Commands, MCP |
| `env` | Deployment environment. Commands that read default to `prod`. Commands that record or decide a deployment require it | Commands, MCP |
| `version`, `from`, `to` | Versions of a contract in the registry | Commands, MCP |
| `revision` | Revision of deployed code, such as a commit | Commands |
| `proposal` | Name of a proposal that is not merged yet | Commands, MCP |
| `status` | HTTP status code of the response to get from the mock server | MCP |
| `fields` | Response or event fields, such as `skus[].price` | Commands, MCP |
| `local` | Read the specs in this repository instead of the registry | Commands |

- Lists are separated by commas in commands and are arrays in MCP.
- Option names use lowercase letters and hyphens. JSON names use camelCase. MCP tool names use snake_case and start with a verb, except `can_i_deploy`, which has the name of its command.

## JSON

`--json` prints the same object as the MCP tool. A command with `--json` prints nothing else to standard output, and its exit code does not change.

| Command | MCP tool |
| --- | --- |
| `ojak search --json` | `search_contracts` |
| `ojak show --json` | `get_contract` |
| `ojak users --json` | `find_users` |
| `ojak diff --json` | `compare_versions` |
| `ojak impact --json` | `check_impact`, `check_draft` |
| `ojak can-i-deploy --json` | `can_i_deploy` |
| `ojak proposals --json` | `list_proposals` |
| `ojak lint --json`, `ojak status --json`, `ojak show --versions --json` | None |

For GraphQL contract inspection and consumer lookup (`ojak show`, `get_contract`, `ojak users`, and `find_users`), use `RootType.field` to select a root field when its bare name is ambiguous, for example `Query.status` or `Mutation.status`. Use the root type name declared in the schema. A unique bare field name still works.

- `safe` indicates that the check found no blocking issue. For `can_i_deploy`, read `verdict` for coverage and `allowed` for the environment policy.
- `problems` lists what differs, each with `path`, `message` and `level`. `block` makes `safe` `false`, and `warn` does not.
- `problems` of a contract in `ojak impact --json` lists the changes that break code generated from the published version. It does not change `safe`, because no service may use those places. `problemsWhenDeployed` of a service that is not deployed lists what its code must handle before it is deployed. For GraphQL this is determined from each known local consumer query against the published and proposed schemas, not from a contract-wide list.
- `registryViolations`, `ruleViolations` and `violations` list broken rules.
- `notes` lists what to do next, one item for each line.
- `next` says how to start using one API.
- A field that does not apply is left out. It is not `null`.
- A contract is `id`, a service is `service`, and an owner is `owner`.

## Errors

An error message says what is wrong, where it is, and what to do, in that order. A place in a file is written as `file:line`. When a name is not found, the message suggests a close name.

MCP results carry the code of the error in `_meta`: `ojak/code` and `ojak/retryable`. A `BUSY` result also has `ojak/retryAfterSeconds`, the seconds to wait before sending the request again.

| Code | Meaning | Retry |
| --- | --- | --- |
| `INVALID_INPUT` | An argument, a spec or a setting is wrong | No |
| `NOT_FOUND` | No such contract, API, service, version or environment | No |
| `AUTH_REQUIRED` | Not logged in, or the login expired | No |
| `FORBIDDEN` | The account has no permission | No |
| `CONFLICT` | Someone else changed the same thing first, or the reviewed plan is out of date | No |
| `BUSY` | An earlier request is still being processed | Yes |
| `UPSTREAM_UNAVAILABLE` | No connection to the registry, Keycloak or the mock server | Yes |
| `UPSTREAM_ERROR` | The registry, Keycloak or the mock server answered with an error | For status 5xx |
| `INTERNAL` | A defect in `ojak` | No |
