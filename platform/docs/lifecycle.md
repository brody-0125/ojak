# Contract lifecycle

[Reference](../README.md) / [한국어](lifecycle.ko.md)

## When a previously published OpenAPI Overlay cannot be compared

Older Ojak versions could produce flow-style YAML starting with `{` after inserting Overlay extension fields into a JSON document. A registry parser that selects JSON from that prefix may reject later compatibility checks, even when the contract is unchanged.

New Overlay output uses a block-style root. If `ojak impact` or `ojak publish` identifies the old representation on an overlaid contract, it reports the artifact and version as an upstream error. Code-first deployment version lookup also refuses to reuse that version automatically. The existing registry body and version history remain unchanged.

Ask the registry administrator to preserve the affected content, version metadata, consumer locks and deployment records, and determine a registry-supported migration in an isolated environment. Confirm the unchanged and incompatible comparisons before resuming publication. A new export alone does not repair an immutable stored version. Do not disable compatibility rules or remove versions simply to clear this error.

## When several versions run together

`ojak` records every version running in each environment, and `impact` and `can-i-deploy` compare against each one.

| Target | When an old version is removed from the records |
| --- | --- |
| Server | When the deployment is done and you run `ojak record-deploy`. If you record the start of a deployment with `--rolling`, both versions are compared until it ends |
| Terminals and apps (`installed: true` in `ojak.yaml`) | When you run `ojak retire <service> --env <env> --revision <version>` |

It is unknown when users update terminals and apps, so old versions are not removed automatically. `ojak` cannot know which versions are still in use, so the owner has to check and run `ojak retire`. Only the CI account can change the deployment records, so run the manual job `ojak:retire` in the pipeline of the default branch.

## Moving to a new major version of an event

When an event needs an incompatible change, create a new topic and move to it. In the example, `order.cancelled` has finished step 3 and still publishes v1.

1. The provider creates a draft with `ojak request topic commerce.order.cancelled.v2`. The draft starts from the v1 schema, and the format, key, purpose and retention you leave out are those of v1.
2. The provider publishes v1 and v2 together. The generated names are `OrderCancelled` and `OrderCancelledV2`.
3. Subscribers move to v2 and deploy. `ojak users commerce.order.cancelled.v1` shows who still uses v1.
4. The provider removes v1 from the spec. If any service that uses v1 is deployed, `ojak impact` and `ojak can-i-deploy` block it.

- Removing a REST API or an event from a spec is blocked the same way while a service that uses it is deployed.
- After v1 is removed from the spec and merged, `ojak search` and the portal no longer show it. Its schema stays in the registry, so `ojak show commerce.order.cancelled.v1` can still read it.
- A deleted contract leaves search and the portal when CI publishes the merged commit. If a deployed service still uses it, it stays and CI names the services.
- `ojak topics` only reports topics removed from the spec. A person deletes them from Kafka.

When you add a field within a major version, add it as optional. The registry accepts a required field, but old messages left in the topic lack it, so a subscriber built with the new code cannot read them. `ojak check` reports such fields.

## Shutting down a service

1. Run `ojak users <service>-api`, and `ojak users <topic>` for each event, to find the services that use it. Wait until they are deployed without the integration.
2. Delete the spec files of the service from `specs/`, empty `uses` and `events` in `ojak.yaml`, run `ojak update` and open an MR. `ojak impact` blocks it while a service that uses the contracts is deployed. Keep the `ojak.yaml` file. Without it `ojak check` fails and the publishing job of the next step does not run.
3. After the merge, the CI job `ojak:publish` removes the contracts from search and the portal. The published versions stay, and `ojak show` can still read them.
4. After the service is shut down, run the manual job `ojak:retire` in the pipeline of the default branch, once per environment. Its variables are `SERVICE`, `ENVIRONMENT` and `REVISION`. If the deployment record stays, it blocks other services that change a contract the old service used.
5. Archive the repository, and remove the service from `policy.yaml` and `catalog.yaml` in the platform repository.

## One repository per service

Each repository holds only the specs and `ojak.yaml` of its own services. `ojak` reads the contracts of other services from the registry, and the APIs that other services use from the deployment records. One repository may hold several services. `ojak` keeps the contracts it has downloaded on the computer and afterwards reads only the list of latest versions. If the registry is unreachable or the proxy returns 502, 503 or 504, local commands can use previously downloaded contracts. The CLI and MCP flag stale results during search, checks and code generation. Deployment checks require current records, so `ojak impact`, `ojak users` and `ojak can-i-deploy` stop. It stops if you are not logged in or lack permission, and CI never uses the stored contracts.

`python3 examples/commerce/tools/split-repos.py <folder>` splits this example into 17 repositories. To compile in the split repositories, [publish the common packages](runtime.md#publishing-the-common-packages). The example references it by folder.

## Proposing a spec and developing together

1. The provider writes the API in the spec, adds `x-draft: [<consumers to review>]` in the overlay file, and opens an MR from a `proposal/<name>` branch. CI proposes the spec with `ojak propose <name>` and prepares a mock server with `ojak mock --proposal <name>`.
2. Consumers read the proposed spec with `ojak show <contract> --proposal <name>`, generate code from it with `ojak add <service>-api --proposal <name>` and start developing against the mock server. Comments go in the MR. The portal home page and service pages show proposals under review, the MR link and the mock address.
3. When the provider changes the spec and proposes again, the revision number goes up. `ojak check` of the consumers says so, and `ojak diff <contract> --from <version>` shows what changed. Consumers regenerate with `ojak update --proposal <name>`.
4. When the MR is merged, CI registers the contracts. `ojak check` of the consumers says that the proposal is merged, and they move to the released version with `ojak update`.
5. After implementing, the provider removes `x-draft`. For an API that restricts callers, it writes `x-allowed-callers`. Until that version is deployed, `ojak can-i-deploy` of the consumers blocks deployment.

To drop a proposal, run the manual job `ojak:withdraw` of the MR pipeline before you close the MR. GitLab runs no pipeline when an MR is closed, so the proposal would stay in the list and in the portal. The job runs `ojak propose <name> --withdraw`. `ojak check` then fails in the services that use the proposal until they remove its APIs from `ojak.yaml`. Proposing the same name again reopens it.

To propose only a response field, add the field as optional with `x-draft: [<service that asks>]` on its schema in the overlay. `ojak approval` requires the approval of that service, and `ojak can-i-deploy` blocks the services that read the field until the provider removes the mark. A service that does not read it is not blocked.

Proposals are kept in a separate registry group, so they do not affect the code or deployment of services that do not use them. Proposal mock servers also get their own address.

### Approval check on proposal MRs

Merging a proposal MR needs approval from one owner of the provider and one owner of the consumer. The last job of the MR pipeline, `ojak:approval`, checks this with `ojak approval`. GitLab Free and Premium use the same job.

| Item | Free | Premium |
| --- | --- | --- |
| Provider approval | `ojak:approval` job | `ojak:approval` job, `specs/` rule in `CODEOWNERS` |
| Consumer approval | `ojak:approval` job | `ojak:approval` job |
| Merge blocking | "Pipelines must succeed" setting | Same setting, plus code owner approval on the default branch |
| Content changes after approval | The job does not count the approval | GitLab removes the approval, and the job does not count it |
| Token | A project token on self-managed GitLab; a service account or dedicated account token on GitLab.com | A project token |

Configure each repository as below.

1. Turn on "Pipelines must succeed" and turn off "Skipped pipelines are considered successful".
2. Forbid direct pushes to the default branch and let only Maintainers merge.
3. Put a token with the `read_api` scope in the CI variable `OJAK_GITLAB_TOKEN`. Mask the variable but do not protect it. Anyone who can open an MR can read this token, so create one that reads only that repository.
4. Write the GitLab users who approve for each team under `approval.teams` in `policy.yaml`. The names there are examples.
5. On Premium, write the owning teams of `/specs/`, `/.gitlab-ci.yml` and `/CODEOWNERS` in `CODEOWNERS`, and turn on "Require approval from code owners" on the default branch.

Approvals by bot accounts do not count. `ojak approval` asks GitLab whether each approver and team member is a bot, and you can also list account names under `approval.bots` in `policy.yaml`. If the lookup fails, the job fails. A team with no member who is not a bot cannot pass, so add a person to `approval.teams`.

- GitLab does not run the pipeline again on approval alone. The person who approved presses the retry button of the `ojak:approval` job.
- On Free, the MR author can remove this job from `.gitlab-ci.yml`. The Maintainer who merges must check.
- Without a token or a connection to GitLab, the job fails and merging is blocked.
- Tested only with a fake GitLab server, not with a real GitLab on any plan.

## Handling specs without trusting them

Many repositories register contracts, and their values go into the code of other services and into the portal. So that one abused repository cannot run code in other services, `ojak` blocks the following.

- The `code-safe` rule of `ojak lint` rejects characters such as quotes and newlines that could terminate a generated string. It checks paths, server addresses, operationIds, tags, field and parameter names, header names, content types and spec versions. Paths allow only letters, digits, `_.~:@+,=%-` and `{name}`. The same check applies to server variable names, defaults and enums. A reference (`$ref`) can point only inside the document.
- The same rule blocks a default of a field or parameter that differs from the declared type or enum, and an enum value that differs from the declared type. A schema whose type is not a single one, such as with `oneOf`, cannot have a string default.
- A value that ends with an odd number of backslashes is blocked too. Descriptions and examples are not blocked; ` .` is added after them when code is generated.
- `ojak add` and `ojak update` run the same check on contracts and proposals received from the registry. If an already registered contract has a problem, no code is generated.
- Extension fields are not passed to the generator. `*/` in descriptions is changed to `* /` so that it cannot end a comment.
- Extension fields are also removed from specs uploaded to the mock server. Only `get`, `post`, `put`, `patch` and `delete` create mock responses.
- The portal escapes everything that other teams wrote, and its Content Security Policy runs only scripts served by the portal itself. The job that builds the portal gets the read-only account, and removes its secret before it runs any npm package.
