//! ojak.yaml에서 정한 확장 헤더. 네 언어가 같은 값을 만든다. platform/test/header-vectors.tsv로 확인한다.
use base64::{engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD}, Engine};
use hmac::{Hmac, Mac};
use http::{HeaderName, HeaderValue};
use sha1::Sha1;
use sha2::{Digest, Sha256, Sha512};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

/// 요청에 붙일 확장 헤더 하나. kind는 env, file, value, sign, provider 가운데 하나다.
pub struct HeaderRule {
    pub name: &'static str,
    pub kind: &'static str,
    pub source: &'static str,
    pub sign: Option<SignRule>,
}

/// 계정을 salt로 서명해 토큰을 만드는 규칙. 기본값과 검사는 ojak이 정한다.
pub struct SignRule {
    pub account: &'static str,
    pub account_env: &'static str,
    pub salt_env: &'static str,
    pub salt_file: &'static str,
    pub salt_encoding: &'static str,
    pub algorithm: &'static str,
    pub expires_in_seconds: u64,
    pub milliseconds: bool,
    pub message: &'static str,
    pub token: &'static str,
    pub encoding: &'static str,
    pub claims: &'static str,
    pub per_request: bool,
}

type Make = Arc<dyn Fn(&str, &str) -> Result<String, String> + Send + Sync>;

fn providers() -> &'static Mutex<HashMap<String, Make>> {
    static PROVIDERS: OnceLock<Mutex<HashMap<String, Make>>> = OnceLock::new();
    PROVIDERS.get_or_init(Default::default)
}

/// ojak.yaml의 provider에 적은 이름으로 함수를 등록한다. client()를 부르기 전에 등록해야 한다.
pub fn register_header_provider(name: &str, provider: impl Fn(&str, &str) -> Result<String, String> + Send + Sync + 'static) {
    providers().lock().unwrap().insert(name.to_string(), Arc::new(provider));
}

pub(crate) struct Header {
    name: HeaderName,
    make: Make,
}

impl Header {
    pub(crate) fn make(&self, method: &str, path: &str) -> Result<(HeaderName, HeaderValue), String> {
        let value = checked(self.name.as_str(), (self.make)(method, path)?)?;
        Ok((self.name.clone(), value))
    }
}

/// 값은 오류 메시지에 넣지 않는다.
fn checked(name: &str, value: String) -> Result<HeaderValue, String> {
    let safe = value.bytes().all(|b| b == b'\t' || (0x20..=0x7e).contains(&b));
    let mut header = safe.then(|| HeaderValue::from_str(&value).ok()).flatten()
        .ok_or_else(|| format!("The value of the header {name} contains characters that cannot be put into a header"))?;
    header.set_sensitive(true);
    Ok(header)
}

fn required(name: &str) -> String {
    std::env::var(name).ok().filter(|v| !v.is_empty())
        .unwrap_or_else(|| panic!("The service does not start because the environment variable {name} is missing"))
}

fn read_secret(file: &str) -> Result<String, String> {
    let content = std::fs::read_to_string(file).map_err(|e| format!("The header file cannot be read: {file}: {e}"))?;
    let text = content.trim_end_matches(['\r', '\n']);
    if text.is_empty() { Err(format!("The header file is empty: {file}")) } else { Ok(text.to_string()) }
}

/// 없는 환경 변수, 파일, 함수가 있으면 서비스를 시작하지 않는다.
pub(crate) fn compile(rules: &'static [HeaderRule]) -> Vec<Header> {
    rules.iter().map(|rule| {
        let make: Make = match rule.kind {
            "value" => Arc::new(move |_, _| Ok(rule.source.to_string())),
            "env" => {
                let found = required(rule.source);
                Arc::new(move |_, _| Ok(found.clone()))
            }
            "file" => Arc::new(move |_, _| read_secret(rule.source)),
            "provider" => providers().lock().unwrap().get(rule.source).cloned()
                .unwrap_or_else(|| panic!("The service does not start because no header provider is registered: {}", rule.source)),
            "sign" => signer(rule.sign.as_ref().expect("A sign rule needs its settings")),
            other => panic!("Unknown header kind: {other}. Update the common package"),
        };
        let name = HeaderName::from_bytes(rule.name.as_bytes()).expect("ojak checks header names");
        if rule.kind == "provider" {
            return Header { name, make };
        }
        // 시작할 때 한 번 만들어 잘못된 설정을 바로 알린다.
        let first = make("", "").and_then(|v| checked(rule.name, v.clone()).map(|_| v))
            .unwrap_or_else(|e| panic!("The service does not start: {e}"));
        let again = rule.kind == "file" || rule.sign.as_ref().is_some_and(|s| s.per_request);
        let make: Make = if again { make } else { Arc::new(move |_, _| Ok(first.clone())) };
        Header { name, make }
    }).collect()
}

fn signer(sign: &'static SignRule) -> Make {
    let account = if sign.account.is_empty() { required(sign.account_env) } else { sign.account.to_string() };
    let fixed = if sign.salt_file.is_empty() { required(sign.salt_env) } else { String::new() };
    Arc::new(move |_, _| {
        let salt = if sign.salt_file.is_empty() { fixed.clone() } else { read_secret(sign.salt_file)? };
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_secs();
        sign_token(sign, &account, &salt, now)
    })
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex(text: &str) -> Option<Vec<u8>> {
    // from_str_radix는 "+f"도 받는다.
    if !text.bytes().all(|b| b.is_ascii_hexdigit()) || text.len() % 2 != 0 {
        return None;
    }
    (0..text.len()).step_by(2).map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok()).collect()
}

fn digest(algorithm: &str, key: &[u8], message: &[u8]) -> Vec<u8> {
    macro_rules! mac {
        ($hash:ty) => {{
            let mut mac = <Hmac<$hash>>::new_from_slice(key).expect("HMAC takes a key of any length");
            mac.update(message);
            mac.finalize().into_bytes().to_vec()
        }};
    }
    match algorithm {
        "hmac-sha1" => mac!(Sha1),
        "hmac-sha256" | "jwt-hs256" => mac!(Sha256),
        "hmac-sha512" | "jwt-hs512" => mac!(Sha512),
        "sha512" => Sha512::digest(message).to_vec(),
        _ => Sha256::digest(message).to_vec(),
    }
}

/// 한 번만 바꾼다. 계정에 {salt} 같은 글자가 있어도 다시 바꾸지 않는다.
fn fill(text: &str, values: &[(&str, &str)]) -> String {
    let (mut out, mut rest) = (String::new(), text);
    while let Some(at) = rest.find('{') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        match values.iter().find(|(name, _)| rest.starts_with(name)) {
            Some((name, value)) => {
                out.push_str(value);
                rest = &rest[name.len()..];
            }
            None => {
                out.push('{');
                rest = &rest[1..];
            }
        }
    }
    out + rest
}

fn json_text(text: &str) -> String {
    text.chars().map(|c| match c {
        '"' | '\\' => format!("\\{c}"),
        c if (c as u32) < 0x20 => format!("\\u{:04x}", c as u32),
        c => c.to_string(),
    }).collect()
}

fn sign_token(sign: &SignRule, account: &str, salt: &str, issued: u64) -> Result<String, String> {
    let key = match sign.salt_encoding {
        "hex" => unhex(salt),
        "base64" => STANDARD.decode(salt).ok(),
        _ => Some(salt.as_bytes().to_vec()),
    }
    .ok_or_else(|| format!("The salt is not {} text", sign.salt_encoding))?;
    if key.is_empty() {
        return Err("The salt is empty".into());
    }
    if sign.algorithm.starts_with("jwt-") {
        let bits = &sign.algorithm[sign.algorithm.len() - 3..];
        let head = format!(r#"{{"alg":"HS{bits}","typ":"JWT"}}"#);
        let expires = if sign.expires_in_seconds > 0 { format!(r#","exp":{}"#, issued + sign.expires_in_seconds) } else { String::new() };
        let payload = format!(r#"{{"sub":"{}","iat":{issued}{expires}{}}}"#, json_text(account), sign.claims);
        let body = format!("{}.{}", URL_SAFE_NO_PAD.encode(head), URL_SAFE_NO_PAD.encode(payload));
        let signature = URL_SAFE_NO_PAD.encode(digest(sign.algorithm, &key, body.as_bytes()));
        return Ok(format!("{body}.{signature}"));
    }
    let unit = if sign.milliseconds { 1000 } else { 1 };
    let (issued_at, expires_at) = ((issued * unit).to_string(), ((issued + sign.expires_in_seconds) * unit).to_string());
    let values = [("{account}", account), ("{issuedAt}", issued_at.as_str()), ("{expiresAt}", expires_at.as_str())];
    let mut in_message = values.to_vec();
    in_message.push(("{salt}", salt));
    let sum = digest(sign.algorithm, &key, fill(sign.message, &in_message).as_bytes());
    let signature = match sign.encoding {
        "base64" => STANDARD.encode(sum),
        "base64url" => URL_SAFE_NO_PAD.encode(sum),
        _ => hex(&sum),
    };
    let mut in_token = values.to_vec();
    in_token.push(("{signature}", &signature));
    Ok(fill(sign.token, &in_token))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keep(text: &str) -> &'static str {
        Box::leak(text.to_string().into_boxed_str())
    }

    #[test]
    fn tokens_match_reference() {
        for line in include_str!("../../../test/header-vectors.tsv").lines() {
            let c: Vec<_> = line.split('\t').collect();
            let sign = SignRule {
                account: "", account_env: "", salt_env: "", salt_file: "", salt_encoding: keep(c[2]), algorithm: keep(c[0]),
                expires_in_seconds: c[5].parse().unwrap(), milliseconds: c[6] == "ms", message: keep(c[8]), token: keep(c[9]),
                encoding: keep(c[7]), claims: if c[10] == "-" { "" } else { keep(c[10]) }, per_request: true,
            };
            assert_eq!(sign_token(&sign, c[3], c[1], c[4].parse().unwrap()).unwrap(), c[11], "{}", c[0]);
        }
    }

    #[test]
    fn bad_salt_is_rejected() {
        for (encoding, salt) in [("hex", "secret!"), ("hex", "abc"), ("hex", "+f"), ("hex", ""), ("base64", "***"), ("base64", "abc"), ("base64", "ab=c"), ("base64", "")] {
            let sign = SignRule {
                account: "", account_env: "", salt_env: "", salt_file: "", salt_encoding: encoding, algorithm: "hmac-sha256",
                expires_in_seconds: 0, milliseconds: false, message: "{account}", token: "{signature}", encoding: "hex", claims: "", per_request: false,
            };
            let error = sign_token(&sign, "order", salt, 0).expect_err(salt);
            assert!(salt.is_empty() || !error.contains(salt), "{error}");
        }
    }
}
