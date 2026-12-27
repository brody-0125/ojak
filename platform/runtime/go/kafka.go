package gateway

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/twmb/franz-go/pkg/kgo"
	"github.com/twmb/franz-go/pkg/sasl/plain"
	"github.com/twmb/franz-go/pkg/sasl/scram"
)

// Delivery는 AsyncAPI에 적힌 전달 설정이다. 값은 생성 코드가 갖고 있다.
type Delivery struct {
	Group       string
	Consumes    []string
	Attempts    int
	DeadLetter  string
	Compression string
}

// Connect는 서비스 계정으로 Kafka에 연결한다. 압축 방식은 franz-go의 기본값인 Snappy 대신 계약에 적힌 것을 쓴다.
func Connect(service string, d Delivery) (*kgo.Client, error) {
	codec, ok := map[string]kgo.CompressionCodec{"none": kgo.NoCompression(), "gzip": kgo.GzipCompression()}[d.Compression]
	if !ok {
		return nil, fmt.Errorf("unsupported compression %q", d.Compression)
	}
	options, err := security(service)
	if err != nil {
		return nil, err
	}
	options = append(options, kgo.SeedBrokers(strings.Split(Env("KAFKA_BROKERS", "localhost:9092"), ",")...), kgo.ProducerBatchCompression(codec))
	if len(d.Consumes) > 0 {
		options = append(options, kgo.ConsumerGroup(d.Group), kgo.ConsumeTopics(d.Consumes...), kgo.DisableAutoCommit(), kgo.ConsumeResetOffset(kgo.NewOffset().AtStart()))
	}
	return kgo.NewClient(options...)
}

// security는 TLS와 인증 방식을 환경 변수로 따로 고른다. KAFKA_SASL_MECHANISM(기본값 plain), KAFKA_SSL=true, 사설 인증서를 쓰면 KAFKA_CA_FILE.
// none은 인증이 없는 Kafka다. 직접 적었을 때만 비밀번호 없이 연결한다.
func security(service string) ([]kgo.Opt, error) {
	var options []kgo.Opt
	switch name := Env("KAFKA_SASL_MECHANISM", "plain"); name {
	case "none":
	case "plain":
		options = append(options, kgo.SASL(plain.Auth{User: service, Pass: Required("KAFKA_PASSWORD")}.AsMechanism()))
	case "scram-sha-256":
		options = append(options, kgo.SASL(scram.Auth{User: service, Pass: Required("KAFKA_PASSWORD")}.AsSha256Mechanism()))
	case "scram-sha-512":
		options = append(options, kgo.SASL(scram.Auth{User: service, Pass: Required("KAFKA_PASSWORD")}.AsSha512Mechanism()))
	default:
		return nil, fmt.Errorf("KAFKA_SASL_MECHANISM must be one of plain, scram-sha-256, scram-sha-512, none: %s", name)
	}
	file := Env("KAFKA_CA_FILE", "")
	switch secure := Env("KAFKA_SSL", strconv.FormatBool(file != "")); secure {
	case "false":
		return options, nil
	case "true":
	default:
		return nil, fmt.Errorf("KAFKA_SSL must be true or false: %s", secure)
	}
	config := &tls.Config{MinVersion: tls.VersionTLS12}
	if file != "" {
		pem, err := os.ReadFile(file)
		if err != nil {
			return nil, err
		}
		config.RootCAs = x509.NewCertPool()
		if !config.RootCAs.AppendCertsFromPEM(pem) {
			return nil, fmt.Errorf("KAFKA_CA_FILE has no PEM certificate: %s", file)
		}
	}
	return append(options, kgo.DialTLSConfig(config)), nil
}

// Consume은 처리를 마친 뒤에만 오프셋을 저장한다. 계속 실패하는 메시지는 실패 토픽으로 보낸다.
func Consume(ctx context.Context, client *kgo.Client, d Delivery, handle func(ctx context.Context, eventID, topic string, body []byte) error) {
	for ctx.Err() == nil {
		fetches := client.PollFetches(ctx)
		fetches.EachError(func(t string, _ int32, err error) { slog.Warn("Kafka receive failed", "topic", t, "error", err) })
		fetches.EachRecord(func(r *kgo.Record) {
			for i := 1; ctx.Err() == nil; i++ {
				id, traced := header(r, "ce_id"), Continue(ctx, header(r, TraceHeader))
				err := errors.New("the ce_id header is missing")
				if id != "" {
					err = handle(traced, id, r.Topic, r.Value)
				}
				if err == nil {
					break
				}
				slog.WarnContext(traced, "Event handling failed", "topic", r.Topic, "event_id", id, "attempt", i, "attempts", d.Attempts, "error", err)
				if i >= d.Attempts && client.ProduceSync(ctx, &kgo.Record{Topic: d.DeadLetter, Key: r.Key, Value: r.Value, Headers: r.Headers}).FirstErr() == nil {
					// 기록하지 않으면 처리하지 못한 이벤트가 아무 표시 없이 실패 토픽으로 간다.
					slog.ErrorContext(traced, "Event moved to the dead letter topic", "topic", r.Topic, "event_id", id, "dead_letter", d.DeadLetter)
					break
				}
				time.Sleep(time.Duration(min(i, 10)) * 200 * time.Millisecond)
			}
		})
		if err := client.CommitUncommittedOffsets(ctx); err != nil && ctx.Err() == nil {
			slog.Warn("Offset commit failed", "error", err)
		}
	}
}

// Event는 outbox에서 꺼낸 이벤트다.
type Event struct {
	ID, Topic, Key, Traceparent string
	Payload                     []byte
	At                          time.Time
}

// Publish는 규칙에 맞는 헤더를 붙여 보내고 저장될 때까지 기다린다.
func Publish(ctx context.Context, client *kgo.Client, service string, e Event) error {
	h := func(key, value string) kgo.RecordHeader { return kgo.RecordHeader{Key: key, Value: []byte(value)} }
	return client.ProduceSync(ctx, &kgo.Record{Topic: e.Topic, Key: []byte(e.Key), Value: e.Payload, Headers: []kgo.RecordHeader{
		h("ce_id", e.ID), h("ce_type", e.Topic), h("ce_source", service), h("ce_time", e.At.UTC().Format(time.RFC3339Nano)), h(TraceHeader, e.Traceparent)}}).FirstErr()
}

func header(r *kgo.Record, key string) string {
	for _, h := range r.Headers {
		if h.Key == key {
			return string(h.Value)
		}
	}
	return ""
}
