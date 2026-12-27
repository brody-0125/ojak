use std::time::Duration;

use prost::Message as _;
use rdkafka::{
    ClientConfig, Offset, TopicPartitionList,
    consumer::{Consumer, StreamConsumer},
    message::{Header, Headers, Message, OwnedHeaders},
    producer::{FutureProducer, FutureRecord},
};
use wms::{OutboundShipped, outbound_shipped::{Line, Package}};

mod wms {
    include!(concat!(env!("OUT_DIR"), "/commerce.wms.v1.rs"));
}

fn config() -> ClientConfig {
    let mut c = ClientConfig::new();
    c.set("bootstrap.servers", std::env::var("KAFKA_BROKERS").unwrap_or_else(|_| "localhost:9092".into()));
    for (k, v) in [("security.protocol", "sasl_plaintext"), ("sasl.mechanism", "PLAIN"), ("sasl.username", "admin"), ("sasl.password", "temp-admin-kafka"), ("group.id", "interop-rust")] {
        c.set(k, v);
    }
    c
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args[0] == "produce" {
        let producer: FutureProducer = config().set("compression.type", &args[2]).create()?;
        let line = Line { sku_id: "SKU".into(), quantity: 5 };
        let body = OutboundShipped { order_id: "ord_interop".into(), packages: vec![Package { package_id: "p1".into(), tracking_number: "T1".into(), lines: vec![line; 100] }], ..Default::default() }.encode_to_vec();
        let headers = OwnedHeaders::new().insert(Header { key: "ce_id", value: Some("1") });
        producer.send(FutureRecord::to(&args[1]).key("ord_interop").payload(&body).headers(headers), Duration::from_secs(10)).await.map_err(|(e, _)| e)?;
        return Ok(());
    }
    for topic in &args[1..] {
        println!("{topic}\t{}", read(topic).await.unwrap_or_else(|e| e.to_string()));
    }
    Ok(())
}

async fn read(topic: &str) -> Result<String, Box<dyn std::error::Error>> {
    let consumer: StreamConsumer = config().create()?;
    let mut partitions = TopicPartitionList::new();
    partitions.add_partition_offset(topic, 0, Offset::Beginning)?;
    consumer.assign(&partitions)?;
    let m = tokio::time::timeout(Duration::from_secs(10), consumer.recv()).await.map_err(|_| "시간 초과")??;
    let e = OutboundShipped::decode(m.payload().ok_or("본문 없음")?)?;
    let id = m.headers().ok_or("헤더 없음")?.get(0).value;
    Ok(if e.order_id == "ord_interop" && e.packages[0].lines.len() == 100 && id == Some(b"1") { "ok" } else { "값이 다름" }.into())
}
