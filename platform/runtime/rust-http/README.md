# Ojak HTTP runtime

Ojak generates call policies for REST clients. This crate applies timeouts,
retry limits and request headers to each matching route.

After publication, add the crate to `Cargo.toml`.

```toml
[dependencies]
ojak_http = "1.1.0"
```

Pass your API base URL and the generated slice of `CallPolicy` values to
`ojak_http::client`. For code that already imports `gateway_http`, use
`gateway_http = { package = "ojak_http", version = "1.1.0" }` instead.

See the [Ojak repository](https://github.com/brody-0125/ojak) for examples.
