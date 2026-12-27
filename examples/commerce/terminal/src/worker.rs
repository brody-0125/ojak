//! 작업자의 동작. 자동 모드와 직접 스캔 모드가 함께 쓴다.
use anyhow::{Context, bail};
use chrono::Utc;
use wms_client::models::{BatchScan, Line, Task, TaskLine, inspection_request::Grade, scan_batch_item, task::Type};

use crate::queue::OfflineQueue;
use crate::wms::{Wms, WmsError, new_id};

pub struct Worker {
    pub wms: Wms,
    pub queue: OfflineQueue,
    /// 통신이 끊긴 상황을 흉내 낸다.
    pub offline: bool,
}

/// 오프라인 스캔은 적치, 피킹, 실사만 할 수 있다.
fn allows_offline(kind: Type) -> bool {
    matches!(kind, Type::Putaway | Type::Pick | Type::Count)
}

impl Worker {
    /// 스캔 하나를 보낸다. 통신이 끊겼으면 보관하고 None을 돌려준다.
    pub async fn scan(&mut self, task: &Task, location: &str, barcode: &str, quantity: i32) -> anyhow::Result<Option<i32>> {
        let now = Utc::now().fixed_offset();
        let scan = BatchScan::new(task.task_id.clone(), new_id(), location.to_owned(), barcode.to_owned(), quantity, now);
        if !self.offline {
            // 보관한 스캔이 있으면 먼저 보내 순서를 지킨다. 연결이 아직 끊겨 있으면 새 스캔도 그 뒤에 보관한다.
            let sent = match self.flush().await {
                Ok(()) => self.wms.scan(&scan).await,
                Err(e) => match e.downcast::<WmsError>() {
                    Ok(e @ WmsError::Unavailable(_)) => Err(e),
                    Ok(e) => return Err(e.into()),
                    Err(e) => return Err(e),
                },
            };
            match sent {
                Ok(remaining) => return Ok(Some(remaining)),
                Err(WmsError::Unavailable(reason)) if allows_offline(task.r#type) => println!("  통신 끊김({reason}), 기기에 보관"),
                Err(e) => return Err(e.into()),
            }
        } else if !allows_offline(task.r#type) {
            bail!("이 작업은 오프라인에서 할 수 없습니다.");
        }
        // 응답만 못 받은 스캔이어도 scanId가 같아 두 번 반영되지 않는다.
        self.queue.push(&scan, now)?;
        Ok(None)
    }

    pub async fn flush(&mut self) -> anyhow::Result<()> {
        let pending = self.queue.pending()?;
        if pending.is_empty() {
            return Ok(());
        }
        let results = self.wms.scan_batch(&pending).await?;
        self.queue.clear()?;
        println!("  보관한 스캔 {}건 전송", pending.len());
        let mut failed = 0;
        for r in results.iter().filter(|r| r.status != scan_batch_item::Status::Accepted) {
            println!("  반영 안 됨 {}: {:?} {}", r.scan_id, r.status, r.code.as_deref().unwrap_or(""));
            failed += 1;
        }
        if failed > 0 {
            bail!("스캔 {failed}건이 반영되지 않았습니다. 관리자에게 확인해 주세요.");
        }
        Ok(())
    }

    /// 지시받은 대로 작업 하나를 끝낸다.
    pub async fn work(&mut self, task: &Task) -> anyhow::Result<()> {
        println!("{:?} {}", task.r#type, task.task_id);
        let drop_connection = self.offline && allows_offline(task.r#type);
        let was_offline = std::mem::replace(&mut self.offline, drop_connection);
        let scanned = self.scan_lines(task).await;
        self.offline = false;
        let result = match scanned {
            Ok(()) => self.finish(task).await,
            Err(e) => Err(e),
        };
        self.offline = was_offline;
        result
    }

    async fn scan_lines(&mut self, task: &Task) -> anyhow::Result<()> {
        for line in task.lines.iter().filter(|l| remaining(l) > 0) {
            let quantity = remaining(line);
            println!("  {} {} x{quantity}", line.location_barcode, line.sku_name);
            if task.r#type == Type::ReturnInspect {
                self.wms.inspect(&task.task_id, &line.sku_barcode, Grade::Restock, quantity).await?;
            } else {
                self.scan(task, &line.location_barcode, &line.sku_barcode, quantity).await?;
            }
        }
        Ok(())
    }

    /// 보관한 스캔을 보내고 작업을 완료한다. 포장이면 송장 발급과 상차까지 한다.
    pub async fn finish(&mut self, task: &Task) -> anyhow::Result<()> {
        self.flush().await?;
        let mut package = None;
        if task.r#type == Type::Pack {
            let outbound = task.outbound_order_id.as_deref().context("출고 번호가 없습니다.")?;
            let lines = task.lines.iter().map(|l| Line::new(l.sku_id.clone(), l.expected_quantity)).collect();
            package = Some(self.wms.pack(outbound, lines).await?);
        }
        if let Some(p) = package {
            println!("  송장 {} 출력 ({}바이트)", p.tracking_number, p.label_zpl.len());
            // 상차를 먼저 기록한다. 완료한 작업은 목록에서 사라지므로, 순서가 반대면 그 사이에 단말이 꺼진 상자를 아무도 상차하지 않는다.
            self.wms.ship(&p.package_id).await?;
            println!("  상차 완료");
        }
        self.wms.complete(&task.task_id).await?;
        println!("  완료");
        Ok(())
    }
}

pub fn remaining(line: &TaskLine) -> i32 {
    (line.expected_quantity - line.scanned_quantity).max(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wms::Device;

    #[tokio::test]
    async fn 연결이_끊긴_동안_스캔을_모두_순서대로_보관한다() {
        // 열었다가 바로 닫은 포트라 연결이 거절된다.
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let device = Device { id: "d".into(), key: "k".into(), worker: "w".into() };
        let path = std::env::temp_dir().join(format!("terminal-outage-{}", new_id()));
        let mut worker = Worker { wms: Wms::unconnected(&format!("http://127.0.0.1:{port}/api/v1"), device), queue: OfflineQueue::open(path), offline: false };
        let task: Task = serde_json::from_value(serde_json::json!({ "taskId": "tsk_1", "type": "PICK", "status": "ASSIGNED", "lines": [] })).unwrap();
        for barcode in ["1", "2", "3"] {
            assert_eq!(worker.scan(&task, "A-01-01", barcode, 1).await.unwrap(), None);
        }
        let kept: Vec<_> = worker.queue.pending().unwrap().into_iter().map(|s| s.sku_barcode).collect();
        worker.queue.clear().unwrap();
        assert_eq!(kept, ["1", "2", "3"]);
    }
}
