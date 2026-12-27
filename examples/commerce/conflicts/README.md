# Conflicting changes

[한국어](README.ko.md)

Run these commands in `examples/commerce/`. Apply one patch at a time. Check the reported impact and revert the patch before trying the next one.

```sh
patch -p1 < conflicts/01-required-field-removed.patch
patch -R -p1 < conflicts/01-required-field-removed.patch
```

| File | Change | Expected result |
| --- | --- | --- |
| 01-required-field-removed | Removes `holds` from `order.confirmed` | Blocked before deployment; lists the 4 subscribers that use the field |
| 02-breaking-rest-change | Renames `remainingQuantity` in the WMS scan response to `remaining` | Blocked before deployment; lists the Rust terminal |
| 03-breaking-graphql-change | Removes `ProductCard.soldOut` | Blocked before deployment; lists the queries that read the field |
| 04-same-name-different-type | `OrderLine` in two topics defines `skuId` as a string in one and a number in the other | The conflict is reported |
| 05-stale-schema-reference | The order AsyncAPI references an old `order.confirmed` schema | `ojak lint` blocks the file it does not read, and the Apicurio registration check blocks it too |
| 06-meaning-changed | Only the meaning of the stock change quantity changes, to a total quantity | Not blocked. `ojak impact` names the field whose description changed, and the owner judges whether the meaning differs |
| 07-unreadable-delivery | Compresses the `shipping.delivered` topic with snappy and puts the schema ID in front of the body | Blocked by the rule check |
| 08-personal-data-leak | Adds an email field without `x-privacy`, removes the reason for receiving the sign-up event, and changes retention to 30 days | Blocked by the rule check |

The result of each gate is in [platform/README.md](../../../platform/docs/ci.md#what-ci-blocks). To see it yourself, apply a patch and run `tools/ci.sh`.
