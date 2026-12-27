## Service integration rules

Connect to the APIs and events of other services with `ojak`. Use the `ojak` MCP server to inspect contracts and check changes. If the server is unavailable, use the CLI.

| Situation | MCP tool | Command |
| --- | --- | --- |
| Find an API or event you need | `search_contracts`, `get_contract` | `ojak search`, `ojak show` |
| Start using an API of another service | `add_api` | `ojak add <service>-api --operations <API> --fields <fields>` |
| Receive an event of another service | `get_contract` with `caller`, then its `next` | `ojak request subscribe <event>`, then `ojak update` |
| Publish a new event | `update_api` after you add it to `specs/` | `ojak request topic <event>`, then `ojak update --local` |
| Try your code without the other services | `call_mock` | `ojak mock --list`, `ojak send-event` |
| Before changing a field of a contract | `find_users` with `fields` | `ojak users <contract> <API> --fields <fields>` |
| After implementing an API of your own spec | | `ojak contract-test --local --endpoint <address of your running service>` |
| After drafting a new spec | `check_draft` | |
| After editing `specs/` or `ojak.yaml` | `check_impact` | `ojak impact --env prod --json` |

### Commands in full

Replace the names with yours. `<service>` is the service you work on. Put field lists in quotes, because the shell reads `[]` as a pattern. For the other options of a command, run `ojak <command> --help`.

```sh
ojak status                                                    # login, servers, settings
ojak search --any stock,inventory --any price --caller <service>
ojak show catalog-openapi getProduct --caller <service> --fields 'name,skus[].price'
ojak add catalog-api --service <service> --operations getProduct --fields 'name,skus[].price'
ojak fields catalog-openapi getProduct                         # fields you can choose
ojak fields catalog-openapi getProduct --only 'name,skus[].price' --service <service>
ojak request subscribe commerce.order.confirmed.v1 --service <service> --purpose '<reason>' --fields orderId
ojak update <service>                                          # after editing ojak.yaml
ojak mock --list --service <service>                           # addresses to run without the real services
ojak send-event commerce.order.confirmed.v1                    # send an example event to local Kafka, to try your handler
ojak users catalog-openapi getProduct --fields 'skus[].price'    # who reads the field
ojak contract-test <service> --local --endpoint http://localhost:8080    # does your running service answer as its spec says
ojak check <service>
ojak impact --env prod --json
```

### Rules

- Do not write code that calls another service yourself. Do not write timeouts or retries either. Generated code handles them.
- Do not edit the `generated` folders or `ojak.lock.json`. Regenerate them with `ojak update`. If `ojak.lock.json` has a merge conflict, merge `ojak.yaml` by hand, take one side of the lock file and run `ojak update`.
- Write in `ojak.yaml` only the fields your code reads. To read a new field, add it to the list and run `ojak update`. Write `all` only when you pass the response through as is.
- After editing `specs/` or `ojak.yaml`, run `ojak check` and then `ojak impact --env prod --json` before you finish. If you used `check_impact`, skip `ojak impact`.
- If a service would break, read why and change the contract so that it does not. Do not remove or rename a field that is in use, and add new fields as optional.
- To retire an API or a field, mark it `deprecated: true` and name the replacement in its description. Remove it only after `find_users` or `ojak users` shows no reader.
- For a service that declared no fields or `all`, it is unknown whether it really uses a field. Ask a person to confirm.
- If the result of the impact check has `meaningChanges`, read `ojak impact --guide` and follow it, also when `safe` is true.
- If the work cannot be done without breaking a contract, stop and tell a person which services are affected and in what order to deploy.
- If a tool or a command says that a login is needed or has expired, ask a person to run `ojak login`. It needs a browser and a person's account.
- Do not run `ojak publish`, `ojak record-deploy` or `ojak topics apply`. CI runs the first two, and the person who manages Kafka runs the last one after the merge.

### When a change needs a proposal

A proposal lets other services write code against a spec that is not implemented yet. It is a draft MR on a `proposal/<name>` branch, and CI runs `ojak propose` for it. `ojak proposals` lists the proposals in review, and `ojak show <contract> --proposal <name>` shows one.

| Change | What to do |
| --- | --- |
| Add an optional field or a new API to your own service, and implement it in the same MR | No proposal. Edit `specs/` and open a normal MR |
| Another service has to start before your new API or field is implemented | Proposal, with `x-draft` on the new part |
| You need an API or a field that another service does not have | Proposal. See "When an API or a field is missing" below |
| Correct a description or an example | No proposal. Check `meaningChanges` |
| Remove or rename a field, change its type, or make it required | A proposal does not make this safe. Add a new field next to the old one, or a new major version of the event |
| Use an API or an event that already exists | No proposal. `ojak add`, or `ojak request subscribe` |
