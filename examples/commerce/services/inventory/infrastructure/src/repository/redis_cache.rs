use async_trait::async_trait;
use inventory_domain::{model::Stock, port::outbound::StockCache};
use redis::{aio::ConnectionManager, AsyncCommands};

const TTL_SECONDS: u64 = 10;

pub struct RedisStockCache {
    conn: ConnectionManager,
}

impl RedisStockCache {
    pub async fn connect(url: &str) -> redis::RedisResult<Self> {
        Ok(Self { conn: redis::Client::open(url)?.get_connection_manager().await? })
    }
}

fn key(sku: &str) -> String {
    format!("stock:{sku}")
}

#[async_trait]
impl StockCache for RedisStockCache {
    async fn get(&self, sku_ids: &[String]) -> Option<Vec<Stock>> {
        let keys: Vec<String> = sku_ids.iter().map(|s| key(s)).collect();
        let values: Vec<Option<String>> = self.conn.clone().mget(&keys).await.ok()?;
        sku_ids
            .iter()
            .zip(values)
            .map(|(id, v)| {
                let (on_hand, reserved) = v?.split_once(':').map(|(a, b)| (a.parse().ok(), b.parse().ok()))?;
                Some(Stock { sku_id: id.clone(), on_hand: on_hand?, reserved: reserved? })
            })
            .collect()
    }

    async fn put(&self, stocks: &[Stock]) {
        let mut c = self.conn.clone();
        for s in stocks {
            let _: redis::RedisResult<()> = c.set_ex(key(&s.sku_id), format!("{}:{}", s.on_hand, s.reserved), TTL_SECONDS).await;
        }
    }

    async fn evict(&self, sku_ids: &[String]) {
        if sku_ids.is_empty() {
            return;
        }
        let keys: Vec<String> = sku_ids.iter().map(|s| key(s)).collect();
        let _: redis::RedisResult<()> = self.conn.clone().del(keys).await;
    }
}
