# Deployment decisions and release policy

[한국어](compatibility.ko.md)

Run `ojak can-i-deploy <service> --env prod --json` or call the MCP tool `can_i_deploy`. Read `verdict` for the comparison result and `allowed` for the decision under the target environment’s [`deployGate` policy](../platform/policy.yaml). Neither command deploys the service.

| Verdict | Condition | Default prod | Default dev and staging |
| --- | --- | --- | --- |
| `NO_COMPARISONS` | No integrations to compare | Allow | Allow |
| `COMPATIBLE` | At least one result and no blocking findings | Allow | Allow |
| `UNKNOWN` | Only missing provider deployment records block the check | Deny | Report and allow |
| `INCOMPATIBLE` | At least one other blocking finding, including an unmerged proposal | Deny | Report and allow |

The legacy `safe` flag is true for the first two rows. `checked` counts integration results, including missing providers. Review warnings and meaning changes separately, and check whether missing consumer records limit coverage. Use [deployment records](../platform/docs/lifecycle.md) to track versions during rollouts.

For request bodies and parameters restricted to integers, Ojak compares the effective inclusive integer endpoints of fractional limits when the endpoints are safe JavaScript integers (for example, `exclusiveMaximum: 2.5` permits 2, but `maximum: 1.8` does not). Ojak compares the original bounds without rounding for other numeric domains and endpoints outside that range. This bound comparison is not a general schema satisfiability proof.

For strict request checks, `oneOf` requires exactly one matching branch and `anyOf` requires at least one. Ojak checks every value in supported finite `enum` and `const` domains, including values that are covered by different branches. It blocks a changed request when a checked old-valid value fails the new schema. If potentially overlapping branches cannot be resolved and the ordinary comparison has no findings, Ojak emits a warning to check exclusivity. This is a bounded check, not a proof for arbitrary composed schemas, recursive or flattened references, patterns or formats. Generated response and event decoding retain their existing behavior.

For OpenAPI 3.1 request Schema Objects, supported bounds and field constraints next to `$ref` apply together with the reference. The check preserves local recursive-edge constraints and reports unsupported adjacent assertions for review. See the [supported scope](../platform/docs/compatibility.md#what-ojak-compares-itself); this does not establish compatibility for arbitrary JSON Schema compositions.

For GraphQL variables, introducing `@oneOf` can restrict the accepted input to one non-null member. Ojak warns at the affected input path, unless the previous input already required its only field. The actual variable values are not recorded, so the warning alone does not block deployment. Invalid query documents remain blocking findings. Review the values your consumer sends before deploying.

## Handle errors in CI

A completed CLI check exits with code 0 if the policy permits deployment and 1 if it denies deployment. An unknown environment or malformed deployment record can also cause failure. Require a valid report and check `allowed` before deploying. A `COMPATIBLE` verdict means at least one integration was compared and no blocking finding was reported under the supported comparison model. It does not prove that all previously valid requests remain valid. Review warnings, including changed unsupported assertions, and validate any unexamined constraints independently.

In a GitLab default-branch pipeline, the CLI exits with code 75 if a newer commit exists and the current contracts have yet to be published. Skip this deployment. See the [deployment template](../platform/ci/deploy.yml).

## Release policy

Treat incompatible changes to CLI options, exit codes, JSON or MCP fields, configuration, lockfiles, generated public APIs and runtime contracts as major changes. Review stricter blocking defaults as potential breaking changes. Use minor releases for compatible features and patches for compatible fixes. Before upgrading, check [Unreleased](../CHANGELOG.md#unreleased), regenerate in a clean branch and inspect the diff. Keep the previous CLI, runtime versions and generated files together for rollback.
