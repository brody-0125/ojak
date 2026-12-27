//! 네 언어의 공통 코드가 같은 상황에서 같은 결과를 내는지 확인한다. 같은 표를 언어마다 시험한다.
use std::{collections::HashMap, sync::{Arc, Mutex}, time::Duration};

use gateway_http::CallPolicy;
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::{TcpListener, TcpStream}};

const POLICIES: &[CallPolicy] = &[
    CallPolicy { method: "PUT", path: "/items/{id}", timeout_ms: 1000, attempt_ms: 100, attempts: 2, headers: &[] },
    CallPolicy { method: "PATCH", path: "/items/{id}", timeout_ms: 1000, attempt_ms: 100, attempts: 1, headers: &[] },
];
type Calls = Arc<Mutex<HashMap<String, u32>>>;

async fn answer(mut socket: TcpStream, calls: Calls) {
    let mut request = String::new();
    while !request.ends_with("same body") {
        let mut part = [0; 1024];
        let n = socket.read(&mut part).await.unwrap();
        if n == 0 { return }
        request.push_str(&String::from_utf8_lossy(&part[..n]));
    }
    let name = request.split(' ').nth(1).unwrap().rsplit('/').next().unwrap().to_string();
    let count = { let mut all = calls.lock().unwrap(); let n = all.entry(name.clone()).or_default(); *n += 1; *n };
    let (status, extra) = match (name.as_str(), count) {
        ("once", 1) | ("patch", _) => (503, ""),
        ("bug", _) => (500, ""),
        ("missing", _) => (404, ""),
        ("wait", 1) => (503, "retry-after: 60\r\n"),
        ("huge", 1) => (503, "retry-after: 99999999999999999999\r\n"),
        ("negative", 1) => (503, "retry-after: -5\r\n"),
        ("reset", 1) => return,
        _ => (200, ""),
    };
    if name == "slow" { tokio::time::sleep(Duration::from_millis(300)).await }
    let _ = socket.write_all(format!("HTTP/1.1 {status} X\r\ncontent-length: 2\r\nconnection: close\r\n{extra}\r\n").as_bytes()).await;
    // 헤더만 먼저 보내고 본문을 늦게 보낸다.
    if name == "body" && count == 1 { tokio::time::sleep(Duration::from_millis(300)).await }
    let _ = socket.write_all(b"ok").await;
}

#[tokio::test]
async fn policy_limits_and_retries() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}/api/v1", listener.local_addr().unwrap());
    let calls = Calls::default();
    let counted = calls.clone();
    tokio::spawn(async move { while let Ok((socket, _)) = listener.accept().await { tokio::spawn(answer(socket, counted.clone())); } });
    let client = gateway_http::client(&base, POLICIES);
    for (method, name, status, times) in [
        ("PUT", "once", 200, 2), ("PUT", "reset", 200, 2), ("PUT", "body", 200, 2), ("PUT", "missing", 404, 1), ("PUT", "bug", 500, 1),
        ("PUT", "wait", 503, 1), ("PUT", "huge", 503, 1), ("PUT", "negative", 200, 2), ("PUT", "slow", 0, 2), ("PATCH", "patch", 503, 1),
    ] {
        let result = client.request(method.parse().unwrap(), format!("{base}/items/{name}")).body("same body").send().await;
        let got = result.map_or(0, |r| r.status().as_u16());
        assert_eq!((name, got, calls.lock().unwrap()[name]), (name, status, times));
    }
    let unknown = client.get(format!("{base}/unknown/1")).send().await.unwrap_err();
    assert!(unknown.to_string().contains("not listed in ojak.yaml"), "{unknown}");
}

#[tokio::test]
async fn non_ascii_path_segment() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let mut part = [0; 1024];
        let _ = socket.read(&mut part).await.unwrap();
        let _ = socket.write_all(b"HTTP/1.1 200 X\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok").await;
    });
    const KOREAN: &[CallPolicy] = &[CallPolicy { method: "GET", path: "/주문/{id}", timeout_ms: 1000, attempt_ms: 500, attempts: 1, headers: &[] }];
    let response = gateway_http::client(&base, KOREAN).get(format!("{base}/주문/1")).send().await.unwrap();
    assert_eq!(response.status().as_u16(), 200);
}

// 다른 origin으로의 redirect는 따라가지 않아 요청의 서비스 키가 나가지 않는다. 같은 origin은 따라간다.
#[tokio::test]
async fn redirect_keeps_key_in_origin() {
    let other = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let away = format!("http://{}/away", other.local_addr().unwrap());
    let leaked = Calls::default();
    let seen = leaked.clone();
    tokio::spawn(async move { while other.accept().await.is_ok() { *seen.lock().unwrap().entry("other".into()).or_default() += 1; } });
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let mut part = [0; 1024];
            let n = socket.read(&mut part).await.unwrap();
            let head = match String::from_utf8_lossy(&part[..n]).split(' ').nth(1) {
                Some("/away") => format!("302 X\r\nlocation: {away}"),
                Some("/here") => "302 X\r\nlocation: /there".to_string(),
                _ => "200 X".to_string(),
            };
            let _ = socket.write_all(format!("HTTP/1.1 {head}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n").as_bytes()).await;
        }
    });
    const ANY: &[CallPolicy] = &[CallPolicy { method: "GET", path: "/{case}", timeout_ms: 2000, attempt_ms: 1000, attempts: 1, headers: &[] }];
    let client = gateway_http::client(&base, ANY);
    for (name, status) in [("away", 302), ("here", 200)] {
        let response = client.get(format!("{base}/{name}")).header("X-Service-Key", "temp-order-key").send().await.unwrap();
        assert_eq!((name, response.status().as_u16()), (name, status));
    }
    assert!(leaked.lock().unwrap().is_empty());
}
