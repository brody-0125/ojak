# CI and interoperability

[Reference](../README.md) / [한국어](ci.ko.md)

See [deployment decisions](../../docs/compatibility.md) for CLI exit codes and MCP fields.

## What CI blocks

Results of putting each change in `examples/commerce/conflicts/` through each check. `test/gates.test.js` verifies them.

| Change | Rule check | Apicurio registration check | Deployment impact |
| --- | --- | --- | --- |
| 01 Required event field removed | | Blocks | Blocks. 4 subscribers that use `holds` |
| 02 REST response field renamed | | Blocks | Blocks. Only the terminal that actually breaks is shown |
| 03 GraphQL field removed | | Blocks (compared by ojak) | Blocks. web, app |
| 04 Same name, different type | | Blocks | Blocks |
| 05 Old schema reference | Blocks (a file ojak does not read) | Blocks | |
| 06 Only the meaning changed | | | Not blocked. `meaningChanges` names the field whose description changed and the service that uses it |
| 07 Delivery some languages cannot read | Blocks | | |
| 08 Missing privacy mark, reason or retention | Blocks | | |

Rules and blocking per environment are in `policy.yaml`. A breaking change is only reported in `dev` and `staging` and blocks deployment in `prod`. Impact analysis covers only recorded consumers. A missing provider record blocks a consumer in production. `--env` accepts only environments in `deployGate` of `policy.yaml`. With another name the command fails and lists the usable names.

## Messages between languages

Results of exchanging messages in four languages. Run again with `node platform/interop/run.js`.

| Delivery | Java | Go | Rust | Node |
| --- | --- | --- | --- | --- |
| Body only, no compression or gzip | Reads | Reads | Reads | Reads |
| Body only, snappy, lz4, zstd | Reads | Reads | Reads | Fails. kafkajs does not support it |
| Apicurio Java serializer defaults (Protobuf) | Fails | Fails | Fails | Reads by chance |
| Schema ID in a header, type information left in the body (Protobuf) | Fails | Fails | Fails | Wrong value |
| Schema ID in a header, type information off (Protobuf) | Reads | Reads | Reads | Reads |

So the body holds only the message, and only none or gzip compression is allowed. The topic's `compression.type` also follows the spec, so if a producer sends snappy, the broker stores it with the compression of the spec.

The same key goes to the same partition whatever language published it. The Rust client has a different default, so the common code matches Java's method (murmur2). The e2e tests check the partition of every event.

## Code-first artifact handoff

For repositories using [code-first source declarations](specifications.md#declaring-code-first-contract-sources), add a producer job to the existing GitLab templates. The following example assumes `EXPORT_IMAGE` is a pinned image containing the project's build tools and Ojak, and `tools/export-contracts.sh` is a project-owned script that exits nonzero on any failed export. Remove only known generated output files in that script before each export. Keep `.ojak-export.json` ignored by Git.

```yaml
ojak:export:
  stage: .pre
  image: $EXPORT_IMAGE
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
  script:
    - unset OJAK_READ_SECRET OJAK_PROPOSE_SECRET OJAK_PUBLISH_SECRET OJAK_CLIENT_SECRET
    - ./tools/export-contracts.sh
    - ojak seal-contracts
  artifacts:
    paths: [specs/, .ojak-export.json]

ojak:check:
  dependencies: [ojak:export]
ojak:impact:
  dependencies: [ojak:export]
ojak:propose:
  dependencies: [ojak:export]
ojak:withdraw:
  dependencies: [ojak:export]
ojak:approval:
  dependencies: [ojak:export]
ojak:publish:
  dependencies: [ojak:export]
```

The [GitLab `dependencies` setting](https://docs.gitlab.com/ci/yaml/#dependencies) selects artifacts from the same pipeline's earlier producer and preserve the stages of the existing verify template. Do not allow the producer to fail or use artifacts from an earlier pipeline on the same ref. The default-branch publish job still runs its own check before publishing with those same bytes. If deployment jobs read contracts, include the producer in their artifact dependencies too, retaining any other needed artifacts and matching their rules (including tag pipelines, if used). Do not configure a deployment to run without a matching producer. Restrict publishing credentials to the jobs that need them. The example unsets Ojak registry credentials before executing project code; this is not a substitute for correctly scoped CI variables.

This is a configuration example, not a claim that the final deployed service was executed. The receipt validates the staged input and revision; a separate build/test still needs to demonstrate that the artifact describes the implementation.
