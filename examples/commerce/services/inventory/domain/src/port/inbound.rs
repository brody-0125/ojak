use crate::model::{InventoryError, Line, Reservation, Stock};
use async_trait::async_trait;

#[async_trait]
pub trait InventoryUseCase: Send + Sync {
    async fn availability(&self, sku_ids: &[String]) -> Result<Vec<Stock>, InventoryError>;
    /// 같은 주문으로 다시 호출하면 기존 예약을 돌려준다. 풀린 예약이면 새 내용으로 다시 잡는다.
    async fn reserve(&self, order_id: &str, lines: Vec<Line>) -> Result<Reservation, InventoryError>;
    async fn release_by_id(&self, reservation_id: &str) -> Result<(), InventoryError>;
    async fn release_expired(&self) -> Result<usize, InventoryError>;
}

/// 주문에서 취소된 범위
pub enum Cancelled {
    All,
    Lines(Vec<Line>),
}

/// event_id는 중복 처리를 막는 기준이다.
#[async_trait]
pub trait InventoryEventUseCase: Send + Sync {
    async fn order_confirmed(&self, event_id: &str, order_id: &str) -> Result<(), InventoryError>;
    async fn order_cancelled(&self, event_id: &str, order_id: &str, cancelled: Cancelled) -> Result<(), InventoryError>;
    async fn outbound_shipped(&self, event_id: &str, order_id: &str, shipped: Vec<Line>) -> Result<(), InventoryError>;
    async fn stock_adjusted(&self, event_id: &str, sku_id: &str, delta: i32) -> Result<(), InventoryError>;
}
