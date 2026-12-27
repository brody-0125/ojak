use chrono::{DateTime, Utc};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Line {
    pub sku_id: String,
    pub quantity: i32,
}

/// 보유 수량은 WMS 이벤트로만, 예약 수량은 주문으로만 바뀐다.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Stock {
    pub sku_id: String,
    pub on_hand: i32,
    pub reserved: i32,
}

impl Stock {
    pub fn empty(sku_id: &str) -> Self {
        Self { sku_id: sku_id.into(), on_hand: 0, reserved: 0 }
    }

    /// 실사로 보유 수량이 예약보다 작아질 수 있으므로 0 아래로는 보여주지 않는다.
    pub fn available(&self) -> i32 {
        (self.on_hand - self.reserved).max(0)
    }

    pub fn sold_out(&self) -> bool {
        self.available() == 0
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReservationStatus {
    Held,
    Confirmed,
    /// 주문을 만들다 실패했거나 결제 기한이 지나 풀린 예약. 같은 주문을 다시 만들면 다시 잡는다.
    Released,
    /// 주문이 취소돼 풀린 예약. 다시 잡지 않는다.
    Cancelled,
    Shipped,
}

#[derive(Debug, Clone)]
pub struct Reservation {
    pub id: String,
    pub order_id: String,
    pub status: ReservationStatus,
    pub lines: Vec<Line>,
    pub expires_at: DateTime<Utc>,
}

impl Reservation {
    /// 토픽이 달라 이벤트 순서가 바뀔 수 있다. 이미 끝난 예약은 되돌리지 않는다.
    pub fn is_open(&self) -> bool {
        matches!(self.status, ReservationStatus::Held | ReservationStatus::Confirmed)
    }
}

#[derive(Debug, thiserror::Error)]
pub enum InventoryError {
    #[error("{0}의 재고가 부족합니다.")]
    OutOfStock(String),
    #[error("이미 끝난 주문의 예약입니다.")]
    ReservationClosed,
    #[error("예약이 없습니다.")]
    ReservationNotFound,
    #[error("저장소 오류: {0}")]
    Storage(String),
}
