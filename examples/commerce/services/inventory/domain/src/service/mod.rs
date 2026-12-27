use std::{collections::BTreeMap, sync::Arc};

use async_trait::async_trait;
use chrono::{Duration, Utc};

use crate::model::{InventoryError, Line, Reservation, ReservationStatus, Stock};
use crate::port::inbound::{Cancelled, InventoryEventUseCase, InventoryUseCase};
use crate::port::outbound::{IdGenerator, InventoryStore, InventoryTx, StockCache};

/// 결제 기한 15분보다 5분 길게 잡아 결제 중에 예약이 풀리지 않게 한다.
const HOLD_MINUTES: i64 = 20;

pub struct InventoryService {
    store: Arc<dyn InventoryStore>,
    cache: Arc<dyn StockCache>,
    ids: Arc<dyn IdGenerator>,
}

impl InventoryService {
    pub fn new(store: Arc<dyn InventoryStore>, cache: Arc<dyn StockCache>, ids: Arc<dyn IdGenerator>) -> Self {
        Self { store, cache, ids }
    }

    /// 재고를 바꾸고, 품절 여부가 달라졌을 때만 이벤트를 남긴다.
    async fn change(tx: &mut dyn InventoryTx, stock: &mut Stock, on_hand: i32, reserved: i32) -> Result<(), InventoryError> {
        let before = stock.sold_out();
        stock.on_hand += on_hand;
        stock.reserved += reserved;
        tx.save_stock(stock).await?;
        if before != stock.sold_out() {
            tx.publish_availability_changed(stock).await?;
        }
        Ok(())
    }

    /// 예약을 끝내고 잡아 둔 수량을 푼다. shipped에는 실제로 나간 수량을 넣는다.
    async fn close(tx: &mut dyn InventoryTx, r: &Reservation, to: ReservationStatus, shipped: &[Line]) -> Result<Vec<String>, InventoryError> {
        if !r.is_open() {
            return Ok(vec![]);
        }
        let ids: Vec<String> = r.lines.iter().chain(shipped).map(|l| l.sku_id.clone()).collect();
        for mut stock in tx.lock_stocks(&ids).await? {
            let (reserved, out) = (quantity_of(&r.lines, &stock.sku_id), quantity_of(shipped, &stock.sku_id));
            Self::change(tx, &mut stock, -out, -reserved).await?;
        }
        tx.set_reservation_status(&r.id, to).await?;
        Ok(ids)
    }

    /// 부분 취소된 수량만 예약에서 뺀다.
    async fn reduce(tx: &mut dyn InventoryTx, mut r: Reservation, cancelled: &[Line]) -> Result<Vec<String>, InventoryError> {
        if !r.is_open() {
            return Ok(vec![]);
        }
        let ids: Vec<String> = cancelled.iter().map(|l| l.sku_id.clone()).collect();
        for mut stock in tx.lock_stocks(&ids).await? {
            let quantity = quantity_of(cancelled, &stock.sku_id).min(quantity_of(&r.lines, &stock.sku_id));
            Self::change(tx, &mut stock, 0, -quantity).await?;
        }
        for l in &mut r.lines {
            l.quantity -= quantity_of(cancelled, &l.sku_id);
        }
        r.lines.retain(|l| l.quantity > 0);
        tx.update_reservation(&r).await?;
        Ok(ids)
    }
}

fn quantity_of(lines: &[Line], sku_id: &str) -> i32 {
    lines.iter().filter(|l| l.sku_id == sku_id).map(|l| l.quantity).sum()
}

#[async_trait]
impl InventoryUseCase for InventoryService {
    async fn availability(&self, sku_ids: &[String]) -> Result<Vec<Stock>, InventoryError> {
        if let Some(hit) = self.cache.get(sku_ids).await {
            return Ok(hit);
        }
        let found = self.store.find_stocks(sku_ids).await?;
        let stocks: Vec<Stock> = sku_ids
            .iter()
            .map(|id| found.iter().find(|s| &s.sku_id == id).cloned().unwrap_or_else(|| Stock::empty(id)))
            .collect();
        self.cache.put(&stocks).await;
        Ok(stocks)
    }

    async fn reserve(&self, order_id: &str, lines: Vec<Line>) -> Result<Reservation, InventoryError> {
        let mut wanted: BTreeMap<String, i32> = BTreeMap::new();
        for l in lines {
            *wanted.entry(l.sku_id).or_default() += l.quantity;
        }
        let ids: Vec<String> = wanted.keys().cloned().collect();

        let mut tx = self.store.begin().await?;
        let released = match tx.lock_reservation_by_order(order_id).await? {
            Some(r) if r.is_open() => return Ok(r),
            Some(r) if r.status == ReservationStatus::Released => Some(r.id),
            Some(_) => return Err(InventoryError::ReservationClosed),
            None => None,
        };
        for mut stock in tx.lock_stocks(&ids).await? {
            let quantity = wanted[&stock.sku_id];
            if stock.available() < quantity {
                return Err(InventoryError::OutOfStock(stock.sku_id));
            }
            Self::change(tx.as_mut(), &mut stock, 0, quantity).await?;
        }
        let reservation = Reservation {
            id: released.clone().unwrap_or_else(|| self.ids.reservation_id()),
            order_id: order_id.into(),
            status: ReservationStatus::Held,
            lines: wanted.into_iter().map(|(sku_id, quantity)| Line { sku_id, quantity }).collect(),
            expires_at: Utc::now() + Duration::minutes(HOLD_MINUTES),
        };
        match released {
            Some(_) => tx.update_reservation(&reservation).await?,
            None => tx.insert_reservation(&reservation).await?,
        }
        tx.commit().await?;
        self.cache.evict(&ids).await;
        Ok(reservation)
    }

    async fn release_by_id(&self, reservation_id: &str) -> Result<(), InventoryError> {
        let mut tx = self.store.begin().await?;
        let r = tx.lock_reservation(reservation_id).await?.ok_or(InventoryError::ReservationNotFound)?;
        // 같은 키로 다시 보낸 요청이 먼저 성공해 주문이 확정됐으면, 앞서 실패한 요청의 취소가 그 예약을 풀지 않게 한다.
        if r.status != ReservationStatus::Held {
            return Ok(());
        }
        let changed = Self::close(tx.as_mut(), &r, ReservationStatus::Released, &[]).await?;
        tx.commit().await?;
        self.cache.evict(&changed).await;
        Ok(())
    }

    async fn release_expired(&self) -> Result<usize, InventoryError> {
        let ids = self.store.find_expired(Utc::now()).await?;
        for id in &ids {
            let mut tx = self.store.begin().await?;
            // 조회와 잠금 사이에 확정됐을 수 있으므로 잠근 뒤 다시 확인한다.
            if let Some(r) = tx.lock_reservation(id).await? {
                if r.status == ReservationStatus::Held {
                    let changed = Self::close(tx.as_mut(), &r, ReservationStatus::Released, &[]).await?;
                    tx.commit().await?;
                    self.cache.evict(&changed).await;
                }
            }
        }
        Ok(ids.len())
    }
}

#[async_trait]
impl InventoryEventUseCase for InventoryService {
    async fn order_confirmed(&self, event_id: &str, order_id: &str) -> Result<(), InventoryError> {
        let mut tx = self.store.begin().await?;
        if !tx.mark_processed(event_id).await? {
            return Ok(());
        }
        let mut changed = vec![];
        if let Some(r) = tx.lock_reservation_by_order(order_id).await? {
            if r.status == ReservationStatus::Released {
                // 주문이 확정됐으므로 예약이 먼저 풀렸어도 다시 잡는다. 그사이 재고가 부족해졌으면 출고할 때 결품으로 처리한다.
                changed = r.lines.iter().map(|l| l.sku_id.clone()).collect();
                for mut stock in tx.lock_stocks(&changed).await? {
                    let quantity = quantity_of(&r.lines, &stock.sku_id);
                    Self::change(tx.as_mut(), &mut stock, 0, quantity).await?;
                }
            }
            if matches!(r.status, ReservationStatus::Held | ReservationStatus::Released) {
                tx.set_reservation_status(&r.id, ReservationStatus::Confirmed).await?;
            }
        }
        tx.commit().await?;
        self.cache.evict(&changed).await;
        Ok(())
    }

    async fn order_cancelled(&self, event_id: &str, order_id: &str, cancelled: Cancelled) -> Result<(), InventoryError> {
        let mut tx = self.store.begin().await?;
        if !tx.mark_processed(event_id).await? {
            return Ok(());
        }
        let mut changed = vec![];
        if let Some(r) = tx.lock_reservation_by_order(order_id).await? {
            changed = match cancelled {
                Cancelled::All => Self::close(tx.as_mut(), &r, ReservationStatus::Cancelled, &[]).await?,
                Cancelled::Lines(lines) => Self::reduce(tx.as_mut(), r, &lines).await?,
            };
        }
        tx.commit().await?;
        self.cache.evict(&changed).await;
        Ok(())
    }

    async fn outbound_shipped(&self, event_id: &str, order_id: &str, shipped: Vec<Line>) -> Result<(), InventoryError> {
        let mut tx = self.store.begin().await?;
        if !tx.mark_processed(event_id).await? {
            return Ok(());
        }
        let mut changed = vec![];
        if let Some(r) = tx.lock_reservation_by_order(order_id).await? {
            changed = Self::close(tx.as_mut(), &r, ReservationStatus::Shipped, &shipped).await?;
        }
        tx.commit().await?;
        self.cache.evict(&changed).await;
        Ok(())
    }

    async fn stock_adjusted(&self, event_id: &str, sku_id: &str, delta: i32) -> Result<(), InventoryError> {
        let mut tx = self.store.begin().await?;
        if !tx.mark_processed(event_id).await? {
            return Ok(());
        }
        let ids = [sku_id.to_string()];
        for mut stock in tx.lock_stocks(&ids).await? {
            Self::change(tx.as_mut(), &mut stock, delta, 0).await?;
        }
        tx.commit().await?;
        self.cache.evict(&ids).await;
        Ok(())
    }
}
