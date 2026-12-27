//! 서비스 계정으로 Kafka에 연결하고, 계약에 적힌 대로 재시도와 실패 토픽을 처리한다.
use std::{future::Future, time::Duration};

use rdkafka::{
    consumer::{CommitMode, Consumer, StreamConsumer},
    error::KafkaError,
    message::{BorrowedMessage, Header, Headers, Message, OwnedHeaders},
    producer::{FutureProducer, FutureRecord},
    ClientConfig,
};

use crate::{env, required, trace};

pub type Error = Box<dyn std::error::Error + Send + Sync>;

/// AsyncAPI에 적힌 전달 설정. 값은 생성 코드가 갖고 있다.
pub struct Delivery {
    pub group: &'static str,
    pub consumes: &'static [&'static str],
    pub attempts: u32,
    pub dead_letter: &'static str,
    pub compression: &'static str,
}

/// TLS와 인증 방식을 환경 변수로 따로 고른다. KAFKA_SASL_MECHANISM(기본값 plain), KAFKA_SSL=true, 사설 인증서를 쓰면 KAFKA_CA_FILE.
/// none은 인증이 없는 Kafka다. 직접 적었을 때만 비밀번호 없이 연결한다.
fn config(service: &str) -> ClientConfig {
    let mut c = ClientConfig::new();
    c.set("bootstrap.servers", env("KAFKA_BROKERS", "localhost:9092"));
    let mechanism = match option("KAFKA_SASL_MECHANISM", "plain").as_str() {
        "none" => None,
        "plain" => Some("PLAIN"),
        "scram-sha-256" => Some("SCRAM-SHA-256"),
        "scram-sha-512" => Some("SCRAM-SHA-512"),
        name => panic!("KAFKA_SASL_MECHANISM must be one of plain, scram-sha-256, scram-sha-512, none: {name}"),
    };
    if let Some(name) = mechanism {
        c.set("sasl.mechanism", name).set("sasl.username", service).set("sasl.password", required("KAFKA_PASSWORD"));
    }
    let ca = option("KAFKA_CA_FILE", "");
    let tls = match option("KAFKA_SSL", if ca.is_empty() { "false" } else { "true" }).as_str() {
        "true" => true,
        "false" => false,
        value => panic!("KAFKA_SSL must be true or false: {value}"),
    };
    if tls {
        // probe는 운영체제의 인증서 폴더를 찾아 쓴다.
        c.set("ssl.ca.location", if ca.is_empty() { "probe" } else { &ca });
    }
    c.set("security.protocol", match (mechanism.is_some(), tls) {
        (true, true) => "SASL_SSL",
        (true, false) => "SASL_PLAINTEXT",
        (false, true) => "SSL",
        (false, false) => "PLAINTEXT",
    });
    c
}

/// 값을 비워 둔 환경 변수는 지정하지 않은 것으로 본다.
fn option(key: &str, default: &str) -> String {
    Some(env(key, default)).filter(|v| !v.is_empty()).unwrap_or_else(|| default.into())
}

/// outbox에서 꺼낸 이벤트
pub struct Event<'a> {
    pub id: &'a str,
    pub topic: &'a str,
    pub key: &'a str,
    pub payload: &'a [u8],
    pub time: chrono::DateTime<chrono::Utc>,
    pub traceparent: &'a str,
}

pub struct Publisher {
    service: &'static str,
    producer: FutureProducer,
}

/// 이벤트와 실패 토픽을 같은 설정으로 보낸다.
fn producer(service: &str, delivery: &Delivery) -> Result<FutureProducer, KafkaError> {
    config(service)
        .set("compression.type", delivery.compression)
        .set("enable.idempotence", "true")
        // librdkafka의 기본 방식은 다른 언어와 다르다. 발행 서비스의 언어를 바꿔도 같은 키가 같은 파티션으로 가야 순서가 유지된다.
        .set("partitioner", "murmur2_random")
        .set("message.timeout.ms", "10000")
        .create()
}

impl Publisher {
    pub fn connect(service: &'static str, delivery: &Delivery) -> Result<Self, KafkaError> {
        Ok(Self { service, producer: producer(service, delivery)? })
    }

    /// 규칙에 맞는 헤더를 붙여 보내고 저장될 때까지 기다린다.
    pub async fn publish(&self, e: Event<'_>) -> Result<(), KafkaError> {
        let time = e.time.to_rfc3339();
        let headers = [("ce_id", e.id), ("ce_type", e.topic), ("ce_source", self.service), ("ce_time", &time), (trace::HEADER, e.traceparent)]
            .into_iter()
            .fold(OwnedHeaders::new(), |all, (key, value)| all.insert(Header { key, value: Some(value) }));
        self.producer.send(FutureRecord::to(e.topic).key(e.key).payload(e.payload).headers(headers), Duration::from_secs(5)).await.map_err(|(e, _)| e)?;
        Ok(())
    }
}

/// 받은 이벤트
pub struct Received {
    pub id: String,
    pub topic: String,
    pub body: Vec<u8>,
}

/// 처리를 마친 뒤에만 오프셋을 저장한다. 계속 실패하는 메시지는 실패 토픽으로 보낸다.
pub async fn consume<F: Future<Output = Result<(), Error>>>(service: &'static str, delivery: &Delivery, handle: impl Fn(Received) -> F) -> Result<(), KafkaError> {
    let consumer: StreamConsumer = config(service).set("group.id", delivery.group).set("enable.auto.commit", "false").set("auto.offset.reset", "earliest").create()?;
    let dead_letter = producer(service, delivery)?;
    consumer.subscribe(delivery.consumes)?;
    loop {
        let message = match consumer.recv().await {
            Ok(m) => m,
            Err(e) => {
                tracing::warn!("Kafka receive failed: {e}");
                tokio::time::sleep(Duration::from_secs(1)).await;
                continue;
            }
        };
        for attempt in 1.. {
            let work = async { handle(received(&message)?).await };
            let Err(e) = trace::scope(header(&message, trace::HEADER), work).await else { break };
            let event_id = header(&message, "ce_id").unwrap_or_default();
            tracing::warn!(topic = message.topic(), event_id, attempt, attempts = delivery.attempts, "Event handling failed: {e}");
            if attempt >= delivery.attempts {
                // 키나 본문이 없던 메시지는 없는 그대로 보낸다. 빈 키로 바꾸면 모두 한 파티션으로 간다.
                let record = FutureRecord { key: message.key(), payload: message.payload(), headers: message.headers().map(|h| h.detach()), ..FutureRecord::<[u8], [u8]>::to(delivery.dead_letter) };
                if dead_letter.send(record, Duration::from_secs(10)).await.is_ok() {
                    // 기록하지 않으면 처리하지 못한 이벤트가 아무 표시 없이 실패 토픽으로 간다.
                    tracing::error!(topic = message.topic(), event_id, dead_letter = delivery.dead_letter, "Event moved to the dead letter topic");
                    break;
                }
            }
            tokio::time::sleep(Duration::from_millis(200 * u64::from(attempt.min(10)))).await;
        }
        if let Err(e) = consumer.commit_message(&message, CommitMode::Async) {
            tracing::warn!("Offset commit failed: {e}");
        }
    }
}

fn received(m: &BorrowedMessage<'_>) -> Result<Received, Error> {
    Ok(Received { id: header(m, "ce_id").ok_or("The ce_id header is missing")?.to_owned(), topic: m.topic().to_owned(), body: m.payload().ok_or("The message has no body")?.to_vec() })
}

fn header<'a>(m: &'a BorrowedMessage<'_>, name: &str) -> Option<&'a str> {
    m.headers()?.iter().find(|h| h.key == name)?.value.and_then(|v| std::str::from_utf8(v).ok())
}
