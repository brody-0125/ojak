module commerce/auth-gateway

go 1.27.5

require (
	github.com/coreos/go-oidc/v3 v3.22.0
	github.com/go-jose/go-jose/v4 v4.1.9
	gitlab.example.com/commerce/platform/platform/runtime/go v0.0.0
	go.yaml.in/yaml/v3 v3.0.6
)

require (
	github.com/klauspost/compress v1.20.5 // indirect
	github.com/pierrec/lz4/v4 v4.1.34 // indirect
	github.com/twmb/franz-go v1.22.5 // indirect
	github.com/twmb/franz-go/pkg/kmsg v1.15.3 // indirect
	golang.org/x/oauth2 v0.36.0 // indirect
)

replace gitlab.example.com/commerce/platform/platform/runtime/go => ../../platform/runtime/go
