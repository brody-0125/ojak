# Authentication and mock servers

[Reference](../README.md) / [한국어](access.ko.md)

## Login and permissions

The portal, `ojak` and CI all log in with Keycloak. Kkachi (Korean for "magpie"), the authentication proxy written here in Go (`kkachi/`), sits in front of Apicurio. It is deployed as a container in the Apicurio Pod. So no central gateway is needed, only permission to deploy into the namespace. Apicurio accepts requests only on `127.0.0.1`, so it cannot be called without the proxy. Seopdari (`seopdari/`), the mock server, checks tokens itself and has no proxy. When either of them cannot read the public keys from Keycloak, it answers `503` instead of `401`, because a new login would not help. Kkachi accepts request bodies up to 10 MB and answers `413` to larger ones.

The same program also stands in front of Kkamagwi, the portal server (`auth/kkamagwi.yaml`). A person who is not logged in goes to Keycloak and comes back to the address they opened. Only people who can read the registry can open the pages and use the portal API. Kkachi and Kkamagwi run in one Pod, and Kkamagwi listens only on `127.0.0.1`.

| Caller | Authentication | Allowed |
| --- | --- | --- |
| Pages and API of the portal | Keycloak login, then an encrypted session cookie | People who can read the registry |
| Panels of the portal that call the mock server | The JWT of the logged-in person | Depends on the role |
| A developer's `ojak` | Their own JWT from `ojak login` | Depends on the role |
| CI MR checks | Service account `ojak-ci-read` | Read the registry only |
| CI proposals | Service account `ojak-ci-propose` | Register proposals and proposal mock specs |
| CI registration and deployment | Service account `ojak-ci` | Register contracts and mock specs, record deployments |
| Shared MCP server | Service account `ojak-mcp` | Read the registry only |
| Portal server Kkamagwi | Service account `kkamagwi` | Read the registry only |
| Services calling mock servers | None | Get example responses |

`ojak login` opens a browser, logs in, and receives the result on a random port of `127.0.0.1` (authorization code + PKCE, RFC 8252). If the browser does not open, open the address shown in the terminal. If you cannot use a browser on this computer, such as over SSH, log in on another device with `ojak login --device`. The `ojak-cli` client of your realm needs the settings below.

- Standard flow and Device authorization grant enabled
- Valid redirect URI: `http://127.0.0.1/callback` (without a port, Keycloak accepts every port)
- PKCE method: `S256` (`ojak login --device` also sends PKCE. With this setting on, older versions of `ojak` that do not send PKCE cannot log in)

Login information is stored in `~/.config/ojak/login.json`, readable only by the owner. The access token is reused until it expires, and even when several `ojak` processes run at once, refresh happens one at a time. Stored tokens are sent only to the registry and mock server addresses in use at login. Changing an address requires a new login. `ojak logout` revokes only the token of `ojak` and keeps the portal login.

CI accounts are split because someone who can push to a branch can edit `.gitlab-ci.yml` and use the secrets of MR jobs. Register all variables below in GitLab as masked.

| CI variable | Account | Protected |
| --- | --- | --- |
| `OJAK_READ_SECRET` | `ojak-ci-read` | No |
| `OJAK_PROPOSE_SECRET` | `ojak-ci-propose` | No |
| `OJAK_PUBLISH_SECRET` | `ojak-ci` | Yes. Passed only to protected branches and tags |

Apicurio roles cannot tell groups apart, so Kkachi refuses requests from `ojak-ci-propose` to register outside the proposal group. The mock server also lets this account register only the specs of proposals.

Only people who can read the registry can use the shared MCP server. The server reads contracts with the `ojak-mcp` account, so the proxy checks the caller's role first.

| Example account (password `temp`) | Group | Read registry | Register | Contract test |
| --- | --- | --- | --- | --- |
| `admin` | platform-admins | Yes | Yes | Yes |
| `owner` | contract-owners | Yes | No | Yes |
| `dev` | developers | Yes | No | Yes |
| `guest` | None | No | No | No |

Users, roles and clients are in `auth/realm.json`, and the paths the proxy opens are in `auth/registry.yaml`, `auth/mcp.yaml` and `auth/kkamagwi.yaml`. Paths without a rule are refused. The local compose file imitates the network layout of a Pod.

Build the images named in `auth/k8s/`, then deploy to Kubernetes with `kubectl create namespace platform` followed by `kubectl apply -k platform/auth`. On k3s 1.33 the Apicurio deployment was checked; the seopdari and portal Pods have not been run there. In a real environment, remove the test Keycloak, database and secrets from `auth/kustomization.yaml` and change the addresses.

- The secrets in `realm.json` and the passwords in `docker-compose.infra.yml` are for this example only. Create new ones in a real environment.
- Register only `/signed-in.html` and `/silent-check-sso.html` in the client `platform-portal`, and only `/-/signed-in` in the client `portal-login`, as addresses to return to after login. In your own realm too, write them without wildcards. Keycloak briefly locks an account after several wrong passwords.
- The top bar shows the name and the profile image of the person who logged in. They come from the `name` and `picture` claims of the token. Without `name` it shows the username, and without an image the first letter of the name. Keycloak has no `picture` attribute at first, so to show images, add `picture` to the user profile of the realm and store the address of an image in it. The browser loads the image directly from that address, which must start with `https`.
- If Keycloak stops, new logins stop. Tokens already issued work until they expire. In the commerce example, new logins of customers and terminals and sign-ups stop. Calls between services do not use Keycloak.
- The gRPC mock port of the mock server (9090) accepts requests on every address. A `NetworkPolicy` blocks this port, so the cluster must support `NetworkPolicy`.
- A logged-in person can write the target address of a contract test. In a real environment, restrict the addresses the mock server can call to test environments.
- A setup with TLS and a setup with several proxy instances have not been tested.

## Mock servers and contract tests

`ojak mock` fills examples into the latest OpenAPI in the registry and uploads it to Seopdari. It also registers GraphQL specs and JSON events, even when the catalog has no OpenAPI contract. If none of these contract kinds can be mocked, the command reports an error. Proposals still register only REST mocks. The mock server keeps specs and test records in PostgreSQL. See [Seopdari deployment and usage](../seopdari/README.md) for its behavior and deployment.

On a portal API page you call the mock server, and on a service page you run contract tests and see past results. The address that `ojak contract-test` reports is also the portal. The screens are in `portal/src/components/panels`, and the browser calls the mock server with the token of the logged-in person.

`ojak contract-test` uses the spec registered in the mock server. To test a changed spec together with its code before the merge, add `--local`.

```sh
ojak contract-test inventory --endpoint http://localhost:8085/api/v1 --local
```

- It reads the spec in this repository and sends the requests from this computer. It needs no mock server and saves no result in the portal.
- Without `--local`, if the spec in this repository differs from the registered one, it says that the test used the registered spec.

Protobuf events are neither published as mocks nor contract tested, so check them with `ojak data-contracts check`.
