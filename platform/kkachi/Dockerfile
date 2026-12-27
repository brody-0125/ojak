FROM golang:1.27-alpine AS build
# 별도 Go 모듈 저장소를 쓰면 --build-arg GOPROXY=주소로 바꾼다.
ARG GOPROXY=https://proxy.golang.org
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
COPY messages messages
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /kkachi .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /kkachi /kkachi
ENTRYPOINT ["/kkachi"]
