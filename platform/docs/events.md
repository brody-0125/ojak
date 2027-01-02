# Events and data contracts

[Reference](../README.md) / [한국어](events.ko.md)

## Topics and ACLs

Topics, retention, partitions and per-service read and write ACLs are created from AsyncAPI. No extension fields are used in AsyncAPI. Unset values follow the rules below.

| Item | When not set | Where to change |
| --- | --- | --- |
| Owner service | The part of the topic name after the prefix. order for `commerce.order.confirmed.v1` | Cannot be changed |
| Partitions | 3 | `bindings.kafka.partitions` of the channel |
| Retention | 7 days. 3 days with directly identifying personal data | `retention.ms` in the channel's `topicConfiguration` |
| Dead letter topic | `<prefix><subscriber>.dead-letter.v1`, kept 3 days | Cannot be changed |
| Delivery attempts | 5 | `delivery.attempts` in `ojak.yaml`, 3 to 10 |

Defaults are in `delivery` and `retention` of `policy.yaml`. A request is an MR that changes AsyncAPI. `ojak topics` only shows the plan, and applying is split as below. No job in `ci/` applies topics, so after the merge the person with the Kafka administrator account runs it for each environment.

| Command | What it does |
| --- | --- |
| `ojak topics apply` | Creates topics, changes settings and adds ACLs. ACLs to revoke are only shown. |
| `ojak topics apply --plan <hash>` | Applies only if the current plan is the same as the reviewed one. |
| `ojak topics apply --revoke --plan <hash>` | Also revokes ACLs removed from the specs. `--revoke` requires `--plan`. |

- If an AsyncAPI channel sets `bindings.kafka.replicas`, `ojak topics` compares it with the assigned replica count of each existing partition. It does not compare the in-sync replica count (ISR) or enforce the creation default. Incomplete metadata is reported as unknown. If counts differ, check for a reassignment in Kafka and run the plan again after it finishes. This notice does not affect the plan hash. Ojak never reassigns replicas.
- `ojak topics` prints a hash of the plan. With `--plan`, the plan is calculated again just before applying; if the hash is different, nothing is changed and the differing items are printed. The plan is saved in the cache of the computer that ran `ojak topics`, so on another computer a different hash prints the whole current plan instead. Items that are only reported, such as topics and accounts not in the specs, do not affect the hash.
- So that the cluster can be shared with other teams, only topics that start with `topicPrefix` in `policy.yaml` (`commerce.` in the example) are handled. ACLs are revoked only from service accounts in the specs, for these topics or consumer groups of their own name.
- Settings not in the spec, such as `max.message.bytes`, keep their current values and are shown in the plan. If a setting cannot be read, nothing is applied and the value to apply by hand is shown.
- Topics not in the specs, and accounts that have ACLs on our topics but are not in the specs, are only reported.
- If the registry could not be reached and stored contracts were read, nothing is applied.

Kafka connection values come from environment variables. `ojak` and the services in all four languages use the same names. A wrong value or a missing password stops the command or service at startup.

| Environment variable | Value |
| --- | --- |
| `KAFKA_BROKERS` | Default `localhost:9092` |
| `KAFKA_USERNAME`, `KAFKA_PASSWORD` | `ojak` takes an account that manages topics and ACLs; the default user name is `admin`. Services use their own name as the user name and take only the password. |
| `KAFKA_SASL_MECHANISM` | `plain` (default), `scram-sha-256`, `scram-sha-512`, `none`. `none` is Kafka without authentication. Only when this value is set does it connect without a password. |
| `KAFKA_SSL` | `true` for TLS. Default `false`; `true` if `KAFKA_CA_FILE` is set |
| `KAFKA_CA_FILE` | Path of a PEM CA file for a private certificate |

TLS and the authentication method are chosen separately. All 8 combinations are supported, and there is no setting to turn off certificate verification. Kafka without authentication cannot tell which service connected. Then `ojak topics apply` only creates topics and says that ACLs were not applied. The same applies when there is authentication but the broker's authorization is off.

`examples/commerce/tools/kafka-security.sh` starts a separate test Kafka and checks for each combination that `ojak` and the Java, Go, Node and Rust services connect. Run it after building the services, with all of them stopped; it takes about 8 minutes. `examples/commerce/tools/kafka-security.sh up` starts only the test Kafka and prints the environment variables to use. Set them for both `examples/commerce/tools/run-local.sh` and `npm test` in `e2e` to run the scenarios on Kafka with TLS and SCRAM.

## Personal data and data contracts

Mark schema fields with `x-privacy` (a `@privacy` comment for Protobuf) as `none`, `indirect` or `direct`. OpenAPI fields are marked in the overlay file. The level sets the maximum retention, and subscribing to an event with personal data needs a reason in the `description` of the AsyncAPI operation.

An API whose response has a `direct` value must limit its callers with `x-allowed-callers`, or know whose data is asked for. It counts as knowing when it requires the header under `identity` in `policy.yaml`, or when it can only be called with one of the tokens listed there.

`ojak data-contracts publish` registers owner team, purpose, level and freshness in the data contract format of Apicurio. The format is based on ODCS v3.1, but its field names differ, so it does not pass the JSON Schema of ODCS. Apicurio also stores the content as labels of the contract. `check` reads recent messages of topics to check structure, freshness and unmarked personal data, and never prints values. It looks only for values shaped like email addresses, mobile phone numbers and Korean resident registration numbers.

## Real usage

HTTP calls are read from Tempo traces and subscriptions from Kafka consumer groups, and compared with `ojak.yaml` and AsyncAPI. Terminals and browsers without a service key are shown as unknown callers. `ojak usage` reads up to 5,000 recent traces per service. Check rarely called APIs over several periods. A call takes a few to a dozen or so seconds to appear in Tempo.
