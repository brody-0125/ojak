# Ojak Kafka runtime

Ojak generates the event types and delivery settings for each service. This crate
connects the service to Kafka, propagates trace context, and applies its retry and
dead-letter policy. Building the native Kafka client requires a C compiler,
CMake, Make and Perl.

After publication, add the crate to `Cargo.toml`.

```toml
[dependencies]
ojak_kafka = "1.1.0"
```

Use `ojak_kafka::kafka::Delivery` with the delivery settings that Ojak generates.
For code that already imports `gateway`, use
`gateway = { package = "ojak_kafka", version = "1.1.0" }` instead.

See the [Ojak repository](https://github.com/brody-0125/ojak) for examples.
