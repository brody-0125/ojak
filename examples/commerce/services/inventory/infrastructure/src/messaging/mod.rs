use std::time::{Duration, Instant};

use deadpool_postgres::Pool;
use gateway::kafka::{Error, Event, Publisher};

const CLEAN_UP_EVERY: Duration = Duration::from_secs(3600);

/// outbox에 쌓인 이벤트를 순서대로 Kafka에 보낸다.
pub struct OutboxRelay {
    pool: Pool,
    publisher: Publisher,
}

impl OutboxRelay {
    pub fn new(pool: Pool) -> Result<Self, Error> {
        Ok(Self { pool, publisher: Publisher::connect("inventory", &events::DELIVERY)? })
    }

    pub async fn run(self) {
        let mut cleaned: Option<Instant> = None;
        loop {
            if cleaned.is_none_or(|at| at.elapsed() > CLEAN_UP_EVERY) {
                if let Err(e) = self.clean_up().await {
                    tracing::warn!("지난 이벤트 삭제 실패: {e}");
                }
                cleaned = Some(Instant::now());
            }
            match self.flush().await {
                Ok(0) => tokio::time::sleep(Duration::from_millis(200)).await,
                Ok(_) => {}
                Err(e) => {
                    tracing::warn!("outbox 발행 실패, 재시도합니다: {e}");
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
            }
        }
    }

    /// 발행한 이벤트는 7일 뒤에 지운다. 처리한 이벤트 번호는 토픽의 보관 기간보다 길게 두어 다시 받아도 알아본다.
    async fn clean_up(&self) -> Result<(), Error> {
        let sql = "DELETE FROM outbox WHERE sent_at < now() - interval '7 days';
                   DELETE FROM processed_event WHERE processed_at < now() - interval '30 days';";
        Ok(self.pool.get().await?.batch_execute(sql).await?)
    }

    async fn flush(&self) -> Result<usize, Error> {
        let mut c = self.pool.get().await?;
        let tx = c.transaction().await?;
        // 인스턴스가 여럿이어도 한 곳만 보내 순서를 지킨다.
        if !tx.query_one("SELECT pg_try_advisory_xact_lock(1)", &[]).await?.get::<_, bool>(0) {
            return Ok(0);
        }
        let rows = tx
            .query("SELECT seq, event_id, topic, key, payload::text, created_at, traceparent FROM outbox WHERE sent_at IS NULL ORDER BY seq LIMIT 100", &[])
            .await?;
        for r in &rows {
            let (id, topic, key, payload): (String, String, String, String) = (r.get(1), r.get(2), r.get(3), r.get(4));
            let traceparent: String = r.get(6);
            let event = Event { id: &id, topic: &topic, key: &key, payload: payload.as_bytes(), time: r.get(5), traceparent: &traceparent };
            self.publisher.publish(event).await?;
            tx.execute("UPDATE outbox SET sent_at = now() WHERE seq = $1", &[&r.get::<_, i64>(0)]).await?;
        }
        tx.commit().await?;
        Ok(rows.len())
    }
}
