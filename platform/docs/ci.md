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
