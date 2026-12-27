use crate::model::{InventoryError, Reservation, ReservationStatus, Stock};
use async_trait::async_trait;
use chrono::{DateTime, Utc};

/// 트랜잭션 하나. commit하지 않고 버리면 되돌린다.
#[async_trait]
pub trait InventoryTx: Send {
    /// 교착을 피하려고 구현체는 sku_id 순서로 잠근다. 없는 SKU는 0으로 만든다.
    async fn lock_stocks(&mut self, sku_ids: &[String]) -> Result<Vec<Stock>, InventoryError>;
    async fn save_stock(&mut self, stock: &Stock) -> Result<(), InventoryError>;
    async fn lock_reservation_by_order(&mut self, order_id: &str) -> Result<Option<Reservation>, InventoryError>;
    async fn lock_reservation(&mut self, id: &str) -> Result<Option<Reservation>, InventoryError>;
    async fn insert_reservation(&mut self, reservation: &Reservation) -> Result<(), InventoryError>;
    /// 상태, 기한, 상품을 모두 바꾼다.
    async fn update_reservation(&mut self, reservation: &Reservation) -> Result<(), InventoryError>;
    async fn set_reservation_status(&mut self, id: &str, status: ReservationStatus) -> Result<(), InventoryError>;
    /// 처음 보는 이벤트면 true
    async fn mark_processed(&mut self, event_id: &str) -> Result<bool, InventoryError>;
    async fn publish_availability_changed(&mut self, stock: &Stock) -> Result<(), InventoryError>;
    async fn commit(self: Box<Self>) -> Result<(), InventoryError>;
}

#[async_trait]
pub trait InventoryStore: Send + Sync {
    async fn begin(&self) -> Result<Box<dyn InventoryTx>, InventoryError>;
    async fn find_stocks(&self, sku_ids: &[String]) -> Result<Vec<Stock>, InventoryError>;
    async fn find_expired(&self, now: DateTime<Utc>) -> Result<Vec<String>, InventoryError>;
}

/// 잃어도 되는 조회 캐시. 실패하면 저장소에서 읽는다.
#[async_trait]
pub trait StockCache: Send + Sync {
    async fn get(&self, sku_ids: &[String]) -> Option<Vec<Stock>>;
    async fn put(&self, stocks: &[Stock]);
    async fn evict(&self, sku_ids: &[String]);
}

pub trait IdGenerator: Send + Sync {
    fn reservation_id(&self) -> String;
}
