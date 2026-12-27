package main

import (
	"context"
	"fmt"
	"os"
	"time"

	"github.com/twmb/franz-go/pkg/kgo"
	"github.com/twmb/franz-go/pkg/sasl/plain"
	"google.golang.org/protobuf/proto"

	"commerce/interop/wmsv1"
)

var codecs = map[string]kgo.CompressionCodec{"none": kgo.NoCompression(), "gzip": kgo.GzipCompression(), "snappy": kgo.SnappyCompression(), "lz4": kgo.Lz4Compression(), "zstd": kgo.ZstdCompression()}

func client(options ...kgo.Opt) *kgo.Client {
	broker := os.Getenv("KAFKA_BROKERS")
	if broker == "" {
		broker = "localhost:9092"
	}
	c, err := kgo.NewClient(append(options, kgo.SeedBrokers(broker), kgo.SASL(plain.Auth{User: "admin", Pass: "temp-admin-kafka"}.AsMechanism()))...)
	if err != nil {
		panic(err)
	}
	return c
}

func main() {
	ctx := context.Background()
	if os.Args[1] == "produce" {
		lines := make([]*wmsv1.OutboundShipped_Line, 100)
		for i := range lines {
			lines[i] = &wmsv1.OutboundShipped_Line{SkuId: "SKU", Quantity: 5}
		}
		c := client(kgo.ProducerBatchCompression(codecs[os.Args[3]]))
		defer c.Close()
		value, _ := proto.Marshal(&wmsv1.OutboundShipped{OrderId: "ord_interop", Packages: []*wmsv1.OutboundShipped_Package{{PackageId: "p1", TrackingNumber: "T1", Lines: lines}}})
		if err := c.ProduceSync(ctx, &kgo.Record{Topic: os.Args[2], Key: []byte("ord_interop"), Value: value, Headers: []kgo.RecordHeader{{Key: "ce_id", Value: []byte("1")}}}).FirstErr(); err != nil {
			fmt.Println(err)
			os.Exit(1)
		}
		return
	}
	for _, topic := range os.Args[2:] {
		fmt.Printf("%s\t%s\n", topic, read(ctx, topic))
	}
}

func read(ctx context.Context, topic string) string {
	c := client(kgo.ConsumeTopics(topic), kgo.ConsumeResetOffset(kgo.NewOffset().AtStart()))
	defer c.Close()
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	fetches := c.PollFetches(ctx)
	if err := fetches.Err(); err != nil {
		return err.Error()
	}
	r := fetches.Records()[0]
	var m wmsv1.OutboundShipped
	if err := proto.Unmarshal(r.Value, &m); err != nil {
		return err.Error()
	}
	if m.GetOrderId() != "ord_interop" || len(m.GetPackages()[0].GetLines()) != 100 || string(r.Headers[0].Value) != "1" {
		return "값이 다름"
	}
	return "ok"
}
