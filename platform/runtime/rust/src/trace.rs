//! W3C traceparent 헤더를 요청에서 이벤트까지 이어 준다.
use std::{
    future::Future,
    sync::OnceLock,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde_json::{json, Value};
use tokio::sync::mpsc;
use tracing::Instrument;

pub const HEADER: &str = "traceparent";

tokio::task_local! {
    static CURRENT: String;
}

/// 받은 추적 번호를 이어받아 `work`를 실행한다. 없거나 잘못됐으면 새 추적을 시작한다.
pub async fn scope<F: Future>(parent: Option<&str>, work: F) -> F::Output {
    CURRENT.scope(child_of(parent), work).await
}

/// 들어온 HTTP 요청의 정보
pub struct Incoming {
    method: String,
    path: String,
    parent: Option<String>,
    caller: Option<String>,
}

impl Incoming {
    pub fn new(method: &http::Method, uri: &http::Uri, headers: &http::HeaderMap) -> Self {
        let header = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
        // 개발용 서비스 키는 temp-서비스-key 형식이다.
        let caller = header("x-service-key").and_then(|k| k.strip_prefix("temp-")?.strip_suffix("-key")).map(str::to_owned);
        Self { method: method.to_string(), path: uri.path().to_owned(), parent: header(HEADER).map(str::to_owned), caller }
    }
}

/// 요청의 추적을 이어받아 처리하고, 끝나면 이 요청의 구간을 추적 서버로 보낸다.
pub async fn serve<B>(service: &'static str, request: Incoming, work: impl Future<Output = http::Response<B>>) -> http::Response<B> {
    let (context, started, clock) = (child_of(request.parent.as_deref()), now(), std::time::Instant::now());
    // 처리하는 동안 남긴 로그에도 추적 번호가 붙는다.
    let span = tracing::error_span!("request", trace_id = &context[3..35]);
    let response = CURRENT.scope(context.clone(), work).instrument(span).await;
    if request.path != "/health" {
        let (status, trace_id, caller) = (response.status().as_u16(), &context[3..35], request.caller.as_deref());
        let message = format!("{} {} {status} {}ms", request.method, request.path, clock.elapsed().as_millis());
        match status {
            500.. => tracing::error!(trace_id, caller, "{message}"),
            400.. => tracing::warn!(trace_id, caller, "{message}"),
            _ => tracing::info!(trace_id, caller, "{message}"),
        }
        let mut attributes = vec![
            attribute("http.request.method", &request.method),
            attribute("url.path", &request.path),
            json!({ "key": "http.response.status_code", "value": { "intValue": response.status().as_u16() } }),
        ];
        attributes.extend(request.caller.as_deref().map(|c| attribute("ojak.caller", c)));
        let mut span = json!({ "traceId": context[3..35], "spanId": context[36..52], "name": format!("{} {}", request.method, request.path), "kind": 2,
            "startTimeUnixNano": started, "endTimeUnixNano": now(), "attributes": attributes });
        if let Some(p) = request.parent.as_deref().filter(|p| parse(p).is_some()) {
            span["parentSpanId"] = json!(p[36..52]);
        }
        // 추적 서버가 느려 줄이 차면 버린다.
        let _ = exporter(service).try_send(span);
    }
    response
}

fn now() -> String {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos().to_string()
}

fn attribute(key: &str, value: &str) -> Value {
    json!({ "key": key, "value": { "stringValue": value } })
}

/// OTLP 규격의 JSON으로 모아 보낸다. 추적 서버가 없어도 요청 처리에는 영향이 없다.
fn exporter(service: &'static str) -> &'static mpsc::Sender<Value> {
    static SENDER: OnceLock<mpsc::Sender<Value>> = OnceLock::new();
    SENDER.get_or_init(|| {
        let (sender, mut spans) = mpsc::channel(1000);
        tokio::spawn(async move {
            let (client, url) = (reqwest::Client::new(), crate::env("OTLP_ENDPOINT", "http://localhost:4318/v1/traces"));
            loop {
                let mut batch = Vec::new();
                if spans.recv_many(&mut batch, 1000).await == 0 {
                    return;
                }
                let body = json!({ "resourceSpans": [{ "resource": { "attributes": [attribute("service.name", service)] },
                    "scopeSpans": [{ "scope": { "name": "gateway" }, "spans": batch }] }] });
                let _ = client.post(&url).timeout(Duration::from_secs(3)).json(&body).send().await;
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        });
        sender
    })
}

/// 다음으로 넘길 traceparent. 예약 작업처럼 요청이 없으면 새로 만든다.
pub fn current() -> String {
    CURRENT.try_with(Clone::clone).unwrap_or_else(|_| child_of(None))
}

fn child_of(parent: Option<&str>) -> String {
    let (trace_id, flags) = parent.and_then(parse).map_or_else(|| (random(32), "01".into()), |(t, f)| (t.to_owned(), f.to_owned()));
    format!("00-{trace_id}-{}-{flags}", random(16))
}

fn parse(value: &str) -> Option<(&str, &str)> {
    let parts: Vec<&str> = value.split('-').collect();
    let [version, trace_id, span_id, flags] = parts[..] else { return None };
    let hex = |s: &str, len: usize| s.len() == len && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    let nonzero = |s: &str| s.bytes().any(|b| b != b'0');
    (version == "00" && hex(trace_id, 32) && nonzero(trace_id) && hex(span_id, 16) && nonzero(span_id) && hex(flags, 2)).then_some((trace_id, flags))
}

fn random(len: usize) -> String {
    uuid::Uuid::new_v4().simple().to_string()[..len].to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    const PARENT: &str = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00";

    #[tokio::test]
    async fn 추적_번호는_잇고_구간_번호는_새로_만든다() {
        let next = scope(Some(PARENT), async { current() }).await;
        assert_eq!((&next[..35], &next[52..]), (&PARENT[..35], "-00"));
        assert_ne!(next[36..52], PARENT[36..52]);
    }

    #[tokio::test]
    async fn 잘못된_헤더면_새로_시작한다() {
        for bad in [None, Some("x"), Some("00-00000000000000000000000000000000-00f067aa0ba902b7-01")] {
            let next = scope(bad, async { current() }).await;
            assert!(parse(&next).is_some());
        }
    }
}
