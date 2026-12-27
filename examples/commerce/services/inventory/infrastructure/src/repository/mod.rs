mod postgres;
mod redis_cache;
pub use postgres::PostgresInventoryStore;
pub use redis_cache::RedisStockCache;

pub struct UuidGenerator;

impl inventory_domain::port::outbound::IdGenerator for UuidGenerator {
    fn reservation_id(&self) -> String {
        format!("rsv_{}", uuid::Uuid::new_v4().simple())
    }
}
