//! API마다 정한 시간 제한과 재시도를 생성된 클라이언트의 모든 요청에 적용한다.
use regex::Regex;
use reqwest::{redirect::Policy, Client, Request, Response};
use reqwest_middleware::{ClientBuilder, ClientWithMiddleware, Error, Middleware, Next, Result};
use std::time::{Duration, Instant};

/// API 하나의 호출 방식. ojak이 스펙과 공통값으로 만든다. attempts가 1이면 다시 보내지 않는다.
pub struct CallPolicy {
    pub method: &'static str,
    pub path: &'static str,
    pub timeout_ms: u64,
    pub attempt_ms: u64,
    pub attempts: u32,
    pub headers: &'static [HeaderRule],
}

mod headers;
pub use headers::{register_header_provider, HeaderRule, SignRule};

struct Policies(Vec<(&'static CallPolicy, Regex, Vec<headers::Header>)>);

// 요청 경로는 ASCII가 아닌 글자가 퍼센트로 인코딩되어 있으므로 스펙의 고정 구간도 같은 모양으로 바꾼다.
fn escape_non_ascii(text: &str) -> String {
    text.bytes().map(|b| if b.is_ascii() { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

pub fn client(base: &str, policies: &'static [CallPolicy]) -> ClientWithMiddleware {
    let root = reqwest::Url::parse(base).expect("The service address must be a valid URL").path().trim_end_matches('/').to_string();
    let variable = Regex::new(r"\{[^}]+\}").unwrap();
    let table = policies.iter().map(|p| {
        let path = format!("{root}{}", p.path);
        let literals: Vec<_> = variable.split(&path).map(|part| regex::escape(&escape_non_ascii(part))).collect();
        let pattern = format!("^{}$", literals.join("[^/]+"));
        (p, Regex::new(&pattern).unwrap(), headers::compile(p.headers))
    }).collect();
    // 서비스 키가 다른 곳으로 가지 않게, origin이 다른 redirect는 따라가지 않고 받은 3xx 응답을 그대로 돌려준다.
    let redirects = Policy::custom(|next| match next.previous().first() {
        Some(first) if first.origin() != next.url().origin() => next.stop(),
        _ if next.previous().len() > 10 => next.error("stopped after 10 redirects"),
        _ => next.follow(),
    });
    let http = Client::builder().redirect(redirects).build().expect("The HTTP client must start");
    ClientBuilder::new(http).with(Policies(table)).build()
}

#[async_trait::async_trait]
impl Middleware for Policies {
    async fn handle(&self, request: Request, extensions: &mut http::Extensions, next: Next<'_>) -> Result<Response> {
        let (method, path) = (request.method().as_str(), request.url().path());
        let (policy, _, extra) = self.0.iter().find(|(p, re, _)| p.method == method && re.is_match(path))
            .ok_or_else(|| Error::Middleware(anyhow::anyhow!("This API is not listed in ojak.yaml: {method} {path}")))?;
        let (method, path) = (method.to_string(), path.to_string());
        let deadline = Instant::now() + Duration::from_millis(policy.timeout_ms);
        let mut attempt = 1;
        loop {
            let mut copy = request.try_clone().ok_or_else(|| Error::Middleware(anyhow::anyhow!("The body cannot be sent again")))?;
            // 시각이 든 토큰은 다시 보낼 때도 새로 만든다.
            for header in extra {
                let (name, value) = header.make(&method, &path).map_err(|e| Error::Middleware(anyhow::anyhow!(e)))?;
                copy.headers_mut().insert(name, value);
            }
            let limit = Duration::from_millis(policy.attempt_ms).min(deadline.saturating_duration_since(Instant::now()));
            let next = next.clone();
            // 본문까지 받아야 끝난 것으로 본다.
            let result = tokio::time::timeout(limit, async {
                let response = next.run(copy, extensions).await?;
                let (status, headers) = (response.status(), response.headers().clone());
                let mut buffered = http::Response::new(response.bytes().await?);
                *buffered.status_mut() = status;
                *buffered.headers_mut() = headers;
                Ok::<_, Error>(Response::from(buffered))
            }).await.unwrap_or_else(|_| Err(Error::Middleware(anyhow::anyhow!("Timed out"))));
            let mut wait = Duration::from_millis(fastrand::u64(0..(100u64 << (attempt - 1)).min(1000)));
            if let Ok(response) = &result {
                if !matches!(response.status().as_u16(), 429 | 502 | 503 | 504) {
                    return result;
                }
                let after = response.headers().get("retry-after").and_then(|v| v.to_str().ok()).unwrap_or("");
                if !after.is_empty() && after.bytes().all(|b| b.is_ascii_digit()) {
                    // 아주 큰 값은 하루로 본다. 어차피 제한 시간을 넘어 다시 보내지 않는다.
                    wait = Duration::from_secs(after.parse().unwrap_or(u64::MAX).min(86_400));
                }
            }
            if attempt >= policy.attempts || Instant::now() + wait >= deadline {
                return result;
            }
            tokio::time::sleep(wait).await;
            attempt += 1;
        }
    }
}
