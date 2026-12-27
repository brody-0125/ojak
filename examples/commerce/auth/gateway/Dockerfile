# 저장소의 최상위 폴더에서 빌드한다: docker build -f examples/commerce/auth/gateway/Dockerfile .
FROM golang:1.27-alpine AS build
# 다른 Go 모듈 저장소를 쓰려면 --build-arg GOPROXY=주소로 바꾼다.
ARG GOPROXY=https://proxy.golang.org
WORKDIR /src
COPY platform/runtime/go platform/runtime/go
COPY examples/commerce/auth/gateway auth/gateway
WORKDIR /src/auth/gateway
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /auth-gateway .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /auth-gateway /auth-gateway
ENTRYPOINT ["/auth-gateway", "-config", "/etc/auth-gateway/config.yaml"]
