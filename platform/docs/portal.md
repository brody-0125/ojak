# Portal operations

[Reference](../README.md) / [한국어](portal.ko.md)

## Portal

The portal runs on Kkamagwi (Korean for "crow"), a Node.js server whose screens are written with Astro. `ojak portal` starts it. Kkamagwi reads the contracts and the production deployment records in the registry, adds the service information in `platform/catalog.yaml`, keeps the result in memory, and makes each page from it. It has no database, because everything comes from the registry and that file. [portal/README.md](../portal/README.md) explains how the code is organized and how to add a page or a language, and [portal/design.md](../portal/design.md) has the rules for colors, type and components.

- `Related services` on a service page lists the services that use this service and the services it uses. A service uses another one when it calls its API or subscribes to its event. Select the number of APIs and events to see their names.
- The service map (`/map/`) opens with every service. `Show` changes the level of detail: domains, teams, services, services and events, or services, events and APIs. Select a service, an API or an event to see only its relations, up to three steps away. Each card shows its relationship. Look for a `Provider` or `Consumer` tag where each arrow meets a service. The provider owns the API or publishes the event. When there are many arrows, the tags appear for the card you point at. The first line of a card names its type: the method and path of a REST API, the query, mutation or subscription of GraphQL, or the format of an event. REST calls, GraphQL calls and events have different lines.
  - `Filters` narrows the map by relation, team, domain and personal data. A team or domain condition keeps a relation when either of its two services matches. While a card is selected, these two conditions are not used. `Display` groups cards by domain or team, highlights the relations between domains, and animates the direction of calls and events. The filters in use are listed above the map, where you can remove them one by one.
  - Enter part of a name, a path or a description in the search field and press Enter to select the closest match. The browser's Back button returns to the previous selection, and Esc clears it.
  - The map opens at a size where names are readable, with the selection in the middle. If the map is larger than the screen, a small map shows where you are, and `Fit` shows everything. On a narrow screen the map runs from top to bottom.
  - Drag a card to move it, or select it and press the arrow buttons. With the keyboard, Tab goes from card to card and Enter selects one. Arrow keys move the map, Shift with an arrow key moves the card, and `+` and `-` zoom. The address keeps the selection and the moved cards, so a copied link opens the same view. `Share` also copies the map as Mermaid text and saves it as SVG or PNG.
  - Above 60 services, the map opens with domains, or with teams if there is only one domain. If a selection is too large to draw, the map draws less and says what it left out.
- The search box (Ctrl K or ⌘K) and `/search/` find services, APIs, GraphQL operations, events, teams and domains with the same rules as `ojak search`. An address copied from code, such as `http://localhost:8092/api/v1/products/PRD-1`, finds the API too. The search box also finds the names of menus, and groups what it finds by type. Both run in the browser with an index they download once.
- GraphQL consumer fields are attributed to the operation kind as well as the field name. If a service has the same field name on multiple roots, the portal uses IDs such as `display.query.status` and `display.mutation.status`, with corresponding anchors on the GraphQL page. A unique field keeps its previous ID, such as `display.page`. Use the IDs in the operation list or search results; an ambiguous old ID no longer selects a root. The CLI and MCP contract inspection selectors and deployment rules are unchanged.
- In the lists, selecting a name opens a summary at the right of the list. On a narrow screen it opens the page.
- The lists of services, APIs and events have a field that narrows the list as you type.
- `/search/`, the three lists and the map have the same `Filters` button. Add conditions there, join them with AND or OR, and put conditions in a group to join them differently. In search and in the lists, each value shows how many results it leaves. See [Filter format](#filter-format).
- Event details open on the schema. The summary shows the effective Kafka settings from the catalog, not a live broker reading. Expand the flow to see declared subscribers, or use the service map for larger graphs. Share a section with `#schema`, `#receive`, `#users` or `#changes`. Use Left and Right to move between tabs and Enter or Space to open one. Switching tabs keeps your draft command on this page. Enter a purpose before copying a command for personal data. Copying does not subscribe a service.
- On API and event pages, select the fields you use to build the `ojak` command that declares them, and copy it with the button. For an event with personal data, also enter the reason for receiving it.
- `Change history` on API and event pages compares each of the newest 20 versions with the one before. It shows added, changed and removed fields and marks breaking changes. GraphQL is not compared.
- Service and team pages show the contacts, by GitLab user name or email address. [Service information in catalog.yaml](#service-information-in-catalogyaml) explains how to write them.
- `/health/` lists missing information, such as services without a team or a description and APIs with no recorded caller, by owning team.
- REST API consumer details combine field declarations from every recorded running revision and any local declaration included in the catalog. If any participating revision or local declaration omits its field list, the portal shows unknown usage (`null` in the JSON API); otherwise, `all` takes precedence over finite field lists. These are declarations, not observed traffic.
- A service that registered contracts but has no production deployment record is also listed. The APIs it calls are not known until it records a deployment, and its page says so.
- The portal is in English and Korean. It follows the language of the browser until you choose another under `Settings` in the header, and the browser remembers the choice. The address is the same in every language, so a shared link opens in the language of the person who opens it. Names and descriptions from the specs appear as the teams wrote them.
- `Settings` also has the light and dark themes. By default the portal follows the device.
- The portal is built to WCAG 2.2 level AA. [portal/design.md](../portal/design.md#accessibility) lists the rules and how each one is checked.
- An API that is only agreed in the spec (`x-draft`) is marked as not implemented yet in the list, on its page, on the map and in search.
- `/llms.txt` lists the pages for coding agents, in English.

### How changes reach the portal

Kkamagwi polls the registry every 30 seconds. When it detects a change, a worker builds a snapshot and replaces the previous snapshot atomically. Building a snapshot took about 8 seconds with 22 services and 92 REST APIs, mostly for service map layout. The portal does not need a rebuild or redeployment.

- If the registry cannot be reached, the pages show the last copy, with a notice that says when it was read.
- Until the first copy is read after a start, the server answers `503` and `/healthz` fails, so Kubernetes sends no requests to it.
- `/health/` shows when the registry was last checked.
- With several replicas, each server makes its own copy, so two of them can differ for up to about 40 seconds.

### Portal API

The same server answers `/api/v1` with the data of the screens as JSON: services, APIs, events, relations, search, contract versions, proposals and missing information. The specification is [portal/openapi.yaml](../portal/openapi.yaml). The API only reads. To register a contract or record a deployment, use `ojak`.

The search API takes the same filter as the pages:

```bash
curl -G localhost:3100/api/v1/search --data-urlencode 'q=주문' \
  --data-urlencode 'filter={"field":"type","comparison":"EQUALS","value":"event"}'
```

Through Kkachi, the API needs the same login as the pages, and a request without a session gets `401`. It accepts only the session cookie of the browser, so programs should use `ojak` or the MCP server. When you run `ojak portal` on your computer, you can call it directly, for example `curl localhost:3100/api/v1/services`.

### Filter format

The pages keep the filter in the address as `?filter=` with URL-encoded JSON, and `/api/v1/search` reads the same JSON. This one finds the APIs that 주문팀 or 결제팀 owns and that are ready to use:

```json
{
  "operator": "AND",
  "conditions": [
    { "operator": "OR", "conditions": [
      { "field": "team", "comparison": "EQUALS", "value": "주문팀" },
      { "field": "team", "comparison": "EQUALS", "value": "결제팀" }
    ] },
    { "field": "access", "comparison": "EQUALS", "value": "ready" }
  ]
}
```

A group has an `operator`, `AND` or `OR`, and a list of `conditions`. A group can hold other groups, and those hold conditions only. A filter has at most 50 conditions. The `comparison` is `EQUALS` or `NOT_EQUALS`.

| `field` | `value` | Pages |
| --- | --- | --- |
| `type` | `api`, `graphql`, `event`, `service`, `team`. The map uses the first three | Search, map |
| `team`, `domain` | A name from the catalog, or `none` for items without one | All |
| `access` | `ready` (implemented, no approval needed), `approval` (needs approval), `draft` (not implemented yet). Only REST APIs have it | Search, APIs |
| `personal` | `true`, `false` | All except services |

The API answers `400` and names the part that is wrong. A page opens without the filter and says so. Links with one condition can use the short form, such as `/map/?team=주문팀`.

### Service information in catalog.yaml

`platform/catalog.yaml` holds what the specs have no place for. API and event descriptions and the owning team stay in the specs. Write the team of a service without a spec, such as an app, in `approval.services` of `policy.yaml`. The portal, `ojak users` and `ojak impact` show it.

| Key | Contents |
| --- | --- |
| `domains` | Groups of services on the Services page, with a title and a description |
| `teams` | The contacts and links (such as a chat channel) of each team |
| `services` | The domain, description, contacts and links (such as a runbook) of each service |
| `synonyms` | Groups of single words with the same meaning, such as `[후기, 리뷰, review]`. Searching for one also finds the others |
| `gitlabUrl` | The address of GitLab. The portal uses it to link user names to their profiles |
| `editUrl` | The address that opens this file for editing. The portal links to it |
| `install` | The command that installs ojak. The first page of the portal shows it under Get started. If you leave it out, that step tells people to ask the platform team for the command |

List contacts as in `CODEOWNERS`, by GitLab user name or email address: `contacts: [order-dev1, kim@example.com]`. Most services need no entry, because the portal looks for contacts in this order:

1. `contacts` of the service
2. `contacts` of the team that owns it
3. The people who approve for that team, under `approval.teams` in `policy.yaml`. Accounts listed in `approval.bots` are left out

Everyone who can log in to the portal sees these user names and email addresses.

Change the file with an MR in the platform repository. An unknown key, a domain that is not defined, a malformed contact or a link that does not start with http stops `ojak portal` from starting. A service or team that is not registered is only written to the log.

This file is part of the portal image, so the portal shows a change after `ci/portal.yml` deploys the new image. `ojak search` and MCP use the synonyms of the installed ojak version, so they find the new words only after you release and install a new version.

### Publishing

Include `ci/portal.yml` in the platform repository. It builds Kkamagwi, puts it in an image, and runs your deploy commands, such as `kubectl set image deployment/kkamagwi kkamagwi="$KKAMAGWI_IMAGE"` and `kubectl rollout status deployment/kkamagwi`. It runs only when `platform/` changes, because the server reads new contracts by itself. If a job fails, the server deployed before stays. The commands were run by hand up to pushing the image to a local image registry, and that image runs with a read-only file system in Docker. The template has not been run in a real GitLab.

`auth/k8s/kkamagwi.yaml` runs Kkamagwi and Kkachi in one Pod. Before deploying, set the items below.

- `REGISTRY_URL` and `KEYCLOAK_REALM_URL` of the server: the server calls these addresses, so addresses inside the cluster work.
- `PORTAL_REALM_URL` and `PORTAL_MOCK_URL` of the server: the browser calls these addresses, so they must be addresses that people can open. Without them, the server uses `KEYCLOAK_REALM_URL` and `MOCK_SERVER_URL`.
- The read account: create the service account `kkamagwi` with the role `sr-readonly` in Keycloak, add it to `clients` in `auth/registry.yaml`, and put its secret in `registry-secret` of the Secret `kkamagwi`.
- The portal address: add it to the `ORIGINS` variable of the mock server, register `/signed-in.html` and `/silent-check-sso.html` under it in Keycloak, and set it as `PORTAL_URL` where `ojak contract-test` runs. The portal works only at the root of a domain.
- The login proxy (Kkachi): write your addresses in `auth/kkamagwi.yaml`. In Keycloak, create the confidential client `portal-login` with PKCE `S256`, the redirect address `/-/signed-in` and the logout address `/`. Put its secret and a random `session-key` of 32 characters or more, such as the output of `openssl rand -base64 32`, in the Secret `kkamagwi`. The portal address must start with `https`. Changing `session-key` logs everyone out of the pages.
- Panels that call the mock server reuse the portal’s Keycloak session. That check needs the portal and Keycloak to be on the same site, such as `portal.example.com` and `sso.example.com`. If they are not, browsers that block third-party cookies ask people to press `Log in` once more on each page, although they do not enter the password again.
- Session time: the proxy asks Keycloak again after `session` (one hour). A person who is still logged in there does not notice. A person who lost access can read the pages until that time ends.
- Direct access to the server: the server does not check the login itself. Keep it on `127.0.0.1` next to Kkachi, and do not open its port with `--host`.
- Links with `#`: when a person has to enter the password, the part after `#` is lost and the page opens at the top.
