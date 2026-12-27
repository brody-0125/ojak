use std::sync::Arc;

use axum::{
    extract::{rejection::{JsonRejection, QueryRejection}, FromRequestParts, Path, Query, State},
    http::{header, request::Parts, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use chrono::{DateTime, Utc};
use inventory_domain::{
    model::{InventoryError, Line},
    port::inbound::InventoryUseCase,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use utoipa::{
    openapi::security::{ApiKey, ApiKeyValue, SecurityScheme},
    Modify, OpenApi, ToSchema,
};
use utoipa_axum::{router::OpenApiRouter, routes};

type Service = Arc<dyn InventoryUseCase>;

#[derive(OpenApi)]
#[openapi(
    info(title = "재고 API", version = "1.0.0", contact(name = "물류팀")),
    servers((url = "http://localhost:8085/api/v1")),
    security(("serviceKey" = [])),
    components(schemas(ProblemBody)),
    modifiers(&ServiceKey)
)]
struct ApiDoc;

struct ServiceKey;

impl Modify for ServiceKey {
    fn modify(&self, api: &mut utoipa::openapi::OpenApi) {
        let key = ApiKeyValue::with_description("X-Service-Key", "서비스별 자격 증명");
        api.components.get_or_insert_default().add_security_scheme("serviceKey", SecurityScheme::ApiKey(ApiKey::Header(key)));
        api.info.description = None;
        api.info.license = None;
    }
}

/// 경로와 스펙을 같은 선언에서 만들므로 둘이 어긋나지 않는다.
fn v1() -> OpenApiRouter<Service> {
    OpenApiRouter::with_openapi(ApiDoc::openapi()).routes(routes!(availability)).routes(routes!(reserve)).routes(routes!(release))
}

pub fn openapi() -> String {
    v1().into_openapi().to_yaml().expect("스펙을 YAML로 쓸 수 있다")
}

pub fn router(service: Service) -> Router {
    let (v1, _) = v1().split_for_parts();
    Router::new().nest("/api/v1", v1).route("/health", get(|| async { "ok" })).with_state(service)
}

struct Problem(StatusCode, &'static str, String);

// 오류 응답의 모양. 실제 본문은 Problem이 만든다.
#[derive(ToSchema)]
#[schema(as = Problem, example = json!({ "type": "about:blank", "title": "OUT_OF_STOCK", "status": 409, "code": "OUT_OF_STOCK", "detail": "재고가 부족합니다." }))]
#[allow(dead_code)]
struct ProblemBody {
    r#type: String,
    title: String,
    #[schema(minimum = 0)]
    status: i32,
    code: String,
    detail: String,
}

impl IntoResponse for Problem {
    fn into_response(self) -> Response {
        let body = json!({ "type": "about:blank", "title": self.1, "status": self.0.as_u16(), "code": self.1, "detail": self.2 });
        (self.0, [(header::CONTENT_TYPE, "application/problem+json")], body.to_string()).into_response()
    }
}

impl From<InventoryError> for Problem {
    fn from(e: InventoryError) -> Self {
        let detail = e.to_string();
        match e {
            InventoryError::OutOfStock(_) => Problem(StatusCode::CONFLICT, "OUT_OF_STOCK", detail),
            InventoryError::ReservationClosed => Problem(StatusCode::CONFLICT, "RESERVATION_CLOSED", detail),
            InventoryError::ReservationNotFound => Problem(StatusCode::NOT_FOUND, "RESERVATION_NOT_FOUND", detail),
            InventoryError::Storage(m) => {
                tracing::error!("{m}");
                Problem(StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL", "처리하지 못했습니다.".into())
            }
        }
    }
}

/// 서비스별 자격 증명. 개발용 키는 temp-<서비스>-key 형식이다.
struct Caller(String);

impl<S: Send + Sync> FromRequestParts<S> for Caller {
    type Rejection = Problem;
    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, Problem> {
        parts
            .headers
            .get("x-service-key")
            .and_then(|v| v.to_str().ok())
            .and_then(|k| k.strip_prefix("temp-")?.strip_suffix("-key"))
            .map(|c| Caller(c.into()))
            .ok_or(Problem(StatusCode::UNAUTHORIZED, "UNAUTHENTICATED", "서비스 자격 증명이 필요합니다.".into()))
    }
}

impl Caller {
    fn require(&self, allowed: &str) -> Result<(), Problem> {
        if self.0 == allowed {
            return Ok(());
        }
        Err(Problem(StatusCode::FORBIDDEN, "CALLER_NOT_ALLOWED", format!("{}은 승인된 호출자가 아닙니다.", self.0)))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AvailabilityQuery {
    sku_ids: String,
}

#[derive(Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(example = json!({ "skuId": "SKU-10023", "available": 1 }))]
struct Item {
    sku_id: String,
    #[schema(minimum = 0)]
    available: i32,
}

#[derive(Serialize, ToSchema)]
#[schema(example = json!({ "items": [{ "skuId": "SKU-10023", "available": 1 }] }))]
struct Availability {
    items: Vec<Item>,
}

#[utoipa::path(
    get, path = "/availability", operation_id = "getAvailability", summary = "판매 가능 수량", tag = "inventory",
    params(("skuIds" = Vec<String>, Query, style = Form, explode = false)),
    responses(
        (status = 200, description = "성공", body = Availability),
        (status = 400, description = "요청 형식 오류", body = ProblemBody, content_type = "application/problem+json"),
        (status = 401, description = "인증 실패", body = ProblemBody, content_type = "application/problem+json"),
    )
)]
async fn availability(State(s): State<Service>, _: Caller, query: Result<Query<AvailabilityQuery>, QueryRejection>) -> Result<Response, Problem> {
    let Query(q) = query.map_err(|e| Problem(StatusCode::BAD_REQUEST, "INVALID_REQUEST", e.body_text()))?;
    let ids: Vec<String> = q.sku_ids.split(',').filter(|v| !v.is_empty()).map(Into::into).collect();
    if ids.is_empty() {
        return Err(Problem(StatusCode::BAD_REQUEST, "INVALID_REQUEST", "skuIds가 필요합니다.".into()));
    }
    let items: Vec<Item> = s.availability(&ids).await?.into_iter().map(|v| Item { available: v.available(), sku_id: v.sku_id }).collect();
    Ok(Json(Availability { items }).into_response())
}

#[derive(Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = Line, example = json!({ "skuId": "SKU-10023", "quantity": 2 }))]
struct LineDto {
    sku_id: String,
    #[schema(minimum = 1)]
    quantity: i32,
}

#[derive(Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(example = json!({ "orderId": "ord_01JFXQ8Z3N", "lines": [{ "skuId": "SKU-10023", "quantity": 2 }] }))]
struct ReservationRequest {
    order_id: String,
    lines: Vec<LineDto>,
}

#[derive(Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = Reservation, example = json!({ "reservationId": "rsv_71", "expiresAt": "2026-12-24T10:15:30Z" }))]
struct ReservationResponse {
    reservation_id: String,
    expires_at: DateTime<Utc>,
}

#[utoipa::path(
    post, path = "/reservations", operation_id = "reserveStock", summary = "재고 예약", tag = "inventory",
    params(("Idempotency-Key" = String, Header)),
    request_body = ReservationRequest,
    responses(
        (status = 201, description = "성공", body = ReservationResponse),
        (status = 400, description = "요청 형식 오류", body = ProblemBody, content_type = "application/problem+json"),
        (status = 401, description = "인증 실패", body = ProblemBody, content_type = "application/problem+json"),
        (status = 403, description = "허용되지 않은 호출자", body = ProblemBody, content_type = "application/problem+json"),
        (status = 409, description = "현재 상태와 충돌", body = ProblemBody, content_type = "application/problem+json"),
    )
)]
async fn reserve(State(s): State<Service>, caller: Caller, headers: HeaderMap, body: Result<Json<ReservationRequest>, JsonRejection>) -> Result<Response, Problem> {
    caller.require("order")?;
    let invalid = |m: String| Problem(StatusCode::BAD_REQUEST, "INVALID_REQUEST", m);
    if !headers.contains_key("idempotency-key") {
        return Err(invalid("Idempotency-Key 헤더가 필요합니다.".into()));
    }
    let Json(req) = body.map_err(|e| invalid(e.body_text()))?;
    if req.lines.is_empty() || req.lines.iter().any(|l| l.quantity < 1) {
        return Err(invalid("수량은 1 이상이어야 합니다.".into()));
    }
    let lines = req.lines.into_iter().map(|l| Line { sku_id: l.sku_id, quantity: l.quantity }).collect();
    let r = s.reserve(&req.order_id, lines).await?;
    Ok((StatusCode::CREATED, Json(ReservationResponse { reservation_id: r.id, expires_at: r.expires_at })).into_response())
}

#[utoipa::path(
    delete, path = "/reservations/{reservationId}", operation_id = "releaseReservation", summary = "재고 예약 취소", tag = "inventory",
    params(("reservationId" = String, Path)),
    responses(
        (status = 204, description = "성공"),
        (status = 401, description = "인증 실패", body = ProblemBody, content_type = "application/problem+json"),
        (status = 403, description = "허용되지 않은 호출자", body = ProblemBody, content_type = "application/problem+json"),
        (status = 404, description = "대상 없음", body = ProblemBody, content_type = "application/problem+json"),
    )
)]
async fn release(State(s): State<Service>, caller: Caller, Path(id): Path<String>) -> Result<StatusCode, Problem> {
    caller.require("order")?;
    s.release_by_id(&id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    /// 저장소의 스펙은 코드에서 만든 것과 같아야 한다. 다르면 main.rs에 적힌 명령으로 다시 만든다.
    #[test]
    fn 저장소의_스펙이_코드와_같다() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let file = dir.ancestors().map(|d| d.join("specs/openapi/inventory.yaml")).find(|f| f.exists()).expect("specs/openapi/inventory.yaml");
        assert!(super::openapi() == std::fs::read_to_string(&file).unwrap(), "코드와 다른 스펙입니다. cargo run -- openapi > ../../specs/openapi/inventory.yaml로 다시 만드세요.");
    }
}
