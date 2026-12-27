pub mod kafka;
pub mod trace;

/// 환경 변수를 읽고, 없으면 기본값을 준다.
pub fn env(key: &str, default: &str) -> String {
    std::env::var(key).unwrap_or_else(|_| default.into())
}

/// 꼭 있어야 하는 비밀값. 없으면 짐작한 값으로 실행하지 않고 멈춘다.
pub fn required(key: &str) -> String {
    std::env::var(key).ok().filter(|v| !v.is_empty()).unwrap_or_else(|| panic!("The service does not start because the environment variable {key} is missing"))
}
