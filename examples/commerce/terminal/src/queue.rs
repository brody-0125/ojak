//! 통신이 끊긴 동안의 스캔을 파일에 순서대로 보관한다. 앱이 꺼져도 남는다.
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;

use anyhow::{Context, bail};
use chrono::{DateTime, Duration, FixedOffset};
use wms_client::models::BatchScan;

/// WMS의 작업 배정은 30분 동안 유효하다. 배정이 끝나기 전에 여유를 두고 멈춘다.
const MAX_OFFLINE: Duration = Duration::minutes(20);

pub struct OfflineQueue {
    path: PathBuf,
}

impl OfflineQueue {
    pub fn open(path: PathBuf) -> Self {
        Self { path }
    }

    pub fn push(&self, scan: &BatchScan, now: DateTime<FixedOffset>) -> anyhow::Result<()> {
        if let Some(first) = self.pending()?.first()
            && now - first.scanned_at > MAX_OFFLINE
        {
            bail!("연결이 끊긴 지 20분이 지나 새 스캔을 받지 않습니다. 통신을 확인해 주세요.");
        }
        let mut file = OpenOptions::new().create(true).append(true).open(&self.path)?;
        writeln!(file, "{}", serde_json::to_string(scan)?)?;
        file.sync_all()?;
        Ok(())
    }

    pub fn pending(&self) -> anyhow::Result<Vec<BatchScan>> {
        let text = match fs::read_to_string(&self.path) {
            Ok(text) => text,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
            Err(e) => return Err(e.into()),
        };
        text.lines().map(|l| serde_json::from_str(l).with_context(|| format!("보관 파일이 깨졌습니다: {}", self.path.display()))).collect()
    }

    /// WMS가 결과를 돌려준 뒤에만 부른다. 그 전에 앱이 꺼지면 같은 scanId로 다시 보낸다.
    pub fn clear(&self) -> anyhow::Result<()> {
        match fs::remove_file(&self.path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
            _ => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scan(id: &str, at: DateTime<FixedOffset>) -> BatchScan {
        BatchScan::new("tsk_1".into(), id.into(), "A-01-01".into(), "880".into(), 1, at)
    }

    #[test]
    fn 순서대로_보관하고_20분이_지나면_막는다() {
        let queue = OfflineQueue::open(std::env::temp_dir().join(format!("terminal-test-{}", uuid::Uuid::now_v7())));
        let start = chrono::Utc::now().fixed_offset();
        queue.push(&scan("a", start), start).unwrap();
        queue.push(&scan("b", start), start + Duration::minutes(19)).unwrap();
        assert!(queue.push(&scan("c", start), start + Duration::minutes(21)).is_err());
        let ids: Vec<_> = queue.pending().unwrap().into_iter().map(|s| s.scan_id).collect();
        assert_eq!(ids, ["a", "b"]);
        queue.clear().unwrap();
        queue.clear().unwrap();
        assert!(queue.pending().unwrap().is_empty());
    }
}
