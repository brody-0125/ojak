mod adapter;
mod controller;

use std::{sync::Arc, time::Duration};

use axum::{extract::Request, middleware::Next, response::Response};
use gateway::{env, trace};
use inventory_domain::{port::inbound::InventoryUseCase, service::InventoryService};
use inventory_infrastructure::{
    messaging::OutboxRelay,
    repository::{PostgresInventoryStore, RedisStockCache, UuidGenerator},
};

async fn trace_requests(request: Request, next: Next) -> Response {
    let incoming = trace::Incoming::new(request.method(), request.uri(), request.headers());
    trace::serve("inventory", incoming, next.run(request)).await
}

/// 종료 신호를 기다린다. 컨테이너의 첫 프로세스는 직접 처리하지 않으면 강제 종료될 때까지 멈추지 않는다.
async fn stop_signal() {
    use tokio::signal::unix::{SignalKind, signal};
    let mut terminate = signal(SignalKind::terminate()).expect("SIGTERM을 기다릴 수 없습니다");
    tokio::select! {
        _ = terminate.recv() => {}
        _ = tokio::signal::ctrl_c() => {}
    }
}

#[tokio::main]
async fn main() -> Result<(), gateway::kafka::Error> {
    // 스펙은 코드에서 만든다. cargo run -- openapi > ../../specs/openapi/inventory.yaml
    if std::env::args().nth(1).as_deref() == Some("openapi") {
        print!("{}", controller::openapi());
        return Ok(());
    }
    tracing_subscriber::fmt().json().flatten_event(true).with_span_list(false).with_env_filter(env("RUST_LOG", "info")).init();

    let mut pg = deadpool_postgres::Config::new();
    pg.url = Some(env("DATABASE_URL", "postgres://app:temp@localhost:5504/app"));
    let pool = pg.create_pool(Some(deadpool_postgres::Runtime::Tokio1), tokio_postgres::NoTls)?;

    let store = Arc::new(PostgresInventoryStore::new(pool.clone()));
    store.migrate().await?;
    let cache = Arc::new(RedisStockCache::connect(&env("REDIS_URL", "redis://localhost:6604")).await?);
    let service = Arc::new(InventoryService::new(store, cache, Arc::new(UuidGenerator)));

    tokio::spawn(OutboxRelay::new(pool)?.run());
    tokio::spawn(adapter::consume(service.clone()));
    let sweeper = service.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(10)).await;
            if let Err(e) = sweeper.release_expired().await {
                tracing::warn!("만료 예약 정리 실패: {e}");
            }
        }
    });

    let listener = tokio::net::TcpListener::bind(format!("0.0.0.0:{}", env("PORT", "8085"))).await?;
    tracing::info!("inventory 시작 {}", listener.local_addr()?);
    axum::serve(listener, controller::router(service).layer(axum::middleware::from_fn(trace_requests)))
        .with_graceful_shutdown(stop_signal())
        .await?;
    Ok(())
}
