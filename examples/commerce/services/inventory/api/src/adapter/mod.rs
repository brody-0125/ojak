use std::sync::Arc;

use events::{models, wms};
use gateway::kafka::{self, Error, Received};
use inventory_domain::{
    model::Line,
    port::inbound::{Cancelled, InventoryEventUseCase},
};
use prost::Message;

pub async fn consume(service: Arc<dyn InventoryEventUseCase>) {
    kafka::consume("inventory", &events::DELIVERY, |event| handle(event, service.clone())).await.expect("Kafka 소비자 설정");
}

/// 생성된 메시지 타입을 여기서 끝내고 domain에는 값만 넘긴다.
async fn handle(e: Received, s: Arc<dyn InventoryEventUseCase>) -> Result<(), Error> {
    let (id, body) = (e.id.as_str(), e.body.as_slice());
    match e.topic.as_str() {
        events::ORDER_CONFIRMED => s.order_confirmed(id, &serde_json::from_slice::<models::OrderConfirmed>(body)?.order_id).await?,
        events::ORDER_CANCELLED_V2 => {
            let e = serde_json::from_slice::<models::OrderCancelledV2>(body)?;
            let lines = e.lines.into_iter().map(|l| Line { sku_id: l.sku_id, quantity: l.quantity }).collect();
            s.order_cancelled(id, &e.order_id, if e.fully_cancelled { Cancelled::All } else { Cancelled::Lines(lines) }).await?
        }
        events::WMS_STOCK_ADJUSTED => {
            let e = wms::StockAdjusted::decode(body)?;
            s.stock_adjusted(id, &e.sku_id, e.quantity_delta).await?
        }
        events::WMS_OUTBOUND_SHIPPED => {
            let e = wms::OutboundShipped::decode(body)?;
            let lines = e.packages.into_iter().flat_map(|p| p.lines).map(|l| Line { sku_id: l.sku_id, quantity: l.quantity }).collect();
            s.outbound_shipped(id, &e.order_id, lines).await?
        }
        other => return Err(format!("구독하지 않는 토픽 {other}").into()),
    }
    Ok(())
}
