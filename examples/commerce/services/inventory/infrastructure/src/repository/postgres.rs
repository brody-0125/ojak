use async_trait::async_trait;
use chrono::{DateTime, Utc};
use deadpool_postgres::{Object, Pool};
use inventory_domain::model::{InventoryError, Line, Reservation, ReservationStatus, Stock};
use inventory_domain::port::outbound::{InventoryStore, InventoryTx};
use tokio_postgres::Row;

fn err(e: impl std::fmt::Display) -> InventoryError {
    InventoryError::Storage(e.to_string())
}

fn to_text(s: ReservationStatus) -> &'static str {
    match s {
        ReservationStatus::Held => "HELD",
        ReservationStatus::Confirmed => "CONFIRMED",
        ReservationStatus::Released => "RELEASED",
        ReservationStatus::Cancelled => "CANCELLED",
        ReservationStatus::Shipped => "SHIPPED",
    }
}

fn from_text(s: &str) -> Result<ReservationStatus, InventoryError> {
    Ok(match s {
        "HELD" => ReservationStatus::Held,
        "CONFIRMED" => ReservationStatus::Confirmed,
        "RELEASED" => ReservationStatus::Released,
        "CANCELLED" => ReservationStatus::Cancelled,
        "SHIPPED" => ReservationStatus::Shipped,
        other => return Err(err(format!("알 수 없는 예약 상태 {other}"))),
    })
}

fn stock(row: &Row) -> Stock {
    Stock { sku_id: row.get(0), on_hand: row.get(1), reserved: row.get(2) }
}

#[derive(Clone)]
pub struct PostgresInventoryStore {
    pool: Pool,
}

impl PostgresInventoryStore {
    pub fn new(pool: Pool) -> Self {
        Self { pool }
    }

    pub async fn migrate(&self) -> Result<(), InventoryError> {
        let c = self.pool.get().await.map_err(err)?;
        c.batch_execute(include_str!("../../migrations/001_init.sql")).await.map_err(err)
    }
}

#[async_trait]
impl InventoryStore for PostgresInventoryStore {
    async fn begin(&self) -> Result<Box<dyn InventoryTx>, InventoryError> {
        let client = self.pool.get().await.map_err(err)?;
        client.batch_execute("BEGIN").await.map_err(err)?;
        Ok(Box::new(PostgresTx { client: Some(client) }))
    }

    async fn find_stocks(&self, sku_ids: &[String]) -> Result<Vec<Stock>, InventoryError> {
        let c = self.pool.get().await.map_err(err)?;
        let rows = c.query("SELECT sku_id, on_hand, reserved FROM stock WHERE sku_id = ANY($1)", &[&sku_ids]).await.map_err(err)?;
        Ok(rows.iter().map(stock).collect())
    }

    async fn find_expired(&self, now: DateTime<Utc>) -> Result<Vec<String>, InventoryError> {
        let c = self.pool.get().await.map_err(err)?;
        let rows = c
            .query("SELECT id FROM reservation WHERE status = 'HELD' AND expires_at < $1 ORDER BY expires_at LIMIT 100", &[&now])
            .await
            .map_err(err)?;
        Ok(rows.iter().map(|r| r.get(0)).collect())
    }
}

struct PostgresTx {
    client: Option<Object>,
}

impl PostgresTx {
    fn c(&self) -> &Object {
        self.client.as_ref().expect("열린 트랜잭션")
    }

    async fn reservation(&self, column: &str, value: &str) -> Result<Option<Reservation>, InventoryError> {
        let sql = format!("SELECT id, order_id, status, expires_at FROM reservation WHERE {column} = $1 FOR UPDATE");
        let Some(row) = self.c().query_opt(&sql, &[&value]).await.map_err(err)? else { return Ok(None) };
        let id: String = row.get(0);
        let lines = self.c().query("SELECT sku_id, quantity FROM reservation_line WHERE reservation_id = $1 ORDER BY sku_id", &[&id]).await.map_err(err)?;
        Ok(Some(Reservation {
            order_id: row.get(1),
            status: from_text(row.get(2))?,
            expires_at: row.get(3),
            lines: lines.iter().map(|l| Line { sku_id: l.get(0), quantity: l.get(1) }).collect(),
            id,
        }))
    }

    async fn insert_lines(&self, r: &Reservation) -> Result<(), InventoryError> {
        for l in &r.lines {
            self.c().execute("INSERT INTO reservation_line VALUES ($1, $2, $3)", &[&r.id, &l.sku_id, &l.quantity]).await.map_err(err)?;
        }
        Ok(())
    }
}

impl Drop for PostgresTx {
    fn drop(&mut self) {
        // commit 없이 버려진 연결은 풀에 돌려주지 않고 닫아 트랜잭션을 되돌린다.
        if let Some(client) = self.client.take() {
            drop(Object::take(client));
        }
    }
}

#[async_trait]
impl InventoryTx for PostgresTx {
    async fn lock_stocks(&mut self, sku_ids: &[String]) -> Result<Vec<Stock>, InventoryError> {
        let mut ids = sku_ids.to_vec();
        ids.sort();
        ids.dedup();
        for id in &ids {
            self.c().execute("INSERT INTO stock (sku_id) VALUES ($1) ON CONFLICT DO NOTHING", &[id]).await.map_err(err)?;
        }
        let rows = self
            .c()
            .query("SELECT sku_id, on_hand, reserved FROM stock WHERE sku_id = ANY($1) ORDER BY sku_id FOR UPDATE", &[&ids])
            .await
            .map_err(err)?;
        Ok(rows.iter().map(stock).collect())
    }

    async fn save_stock(&mut self, s: &Stock) -> Result<(), InventoryError> {
        self.c().execute("UPDATE stock SET on_hand = $2, reserved = $3 WHERE sku_id = $1", &[&s.sku_id, &s.on_hand, &s.reserved]).await.map_err(err)?;
        Ok(())
    }

    async fn lock_reservation_by_order(&mut self, order_id: &str) -> Result<Option<Reservation>, InventoryError> {
        self.reservation("order_id", order_id).await
    }

    async fn lock_reservation(&mut self, id: &str) -> Result<Option<Reservation>, InventoryError> {
        self.reservation("id", id).await
    }

    async fn insert_reservation(&mut self, r: &Reservation) -> Result<(), InventoryError> {
        self.c()
            .execute("INSERT INTO reservation (id, order_id, status, expires_at) VALUES ($1, $2, $3, $4)", &[&r.id, &r.order_id, &to_text(r.status), &r.expires_at])
            .await
            .map_err(err)?;
        self.insert_lines(r).await
    }

    async fn update_reservation(&mut self, r: &Reservation) -> Result<(), InventoryError> {
        self.c().execute("UPDATE reservation SET status = $2, expires_at = $3 WHERE id = $1", &[&r.id, &to_text(r.status), &r.expires_at]).await.map_err(err)?;
        self.c().execute("DELETE FROM reservation_line WHERE reservation_id = $1", &[&r.id]).await.map_err(err)?;
        self.insert_lines(r).await
    }

    async fn set_reservation_status(&mut self, id: &str, status: ReservationStatus) -> Result<(), InventoryError> {
        self.c().execute("UPDATE reservation SET status = $2 WHERE id = $1", &[&id, &to_text(status)]).await.map_err(err)?;
        Ok(())
    }

    async fn mark_processed(&mut self, event_id: &str) -> Result<bool, InventoryError> {
        let n = self.c().execute("INSERT INTO processed_event (event_id) VALUES ($1) ON CONFLICT DO NOTHING", &[&event_id]).await.map_err(err)?;
        Ok(n == 1)
    }

    async fn publish_availability_changed(&mut self, s: &Stock) -> Result<(), InventoryError> {
        let event = events::models::InventoryAvailabilityChanged::new(s.sku_id.clone(), s.sold_out(), Utc::now().fixed_offset());
        let payload = serde_json::to_value(event).map_err(err)?;
        self.c()
            .execute(
                "INSERT INTO outbox (event_id, topic, key, payload, traceparent) VALUES ($1, $2, $3, $4, $5)",
                &[&uuid::Uuid::new_v4().to_string(), &events::INVENTORY_AVAILABILITY_CHANGED, &s.sku_id, &payload, &gateway::trace::current()],
            )
            .await
            .map_err(err)?;
        Ok(())
    }

    async fn commit(mut self: Box<Self>) -> Result<(), InventoryError> {
        self.c().batch_execute("COMMIT").await.map_err(err)?;
        self.client.take(); // 정상 종료한 연결은 풀로 돌아간다.
        Ok(())
    }
}
