//! 생성된 WMS 클라이언트를 감싸 재로그인을 맡는다. 시간 제한과 재시도는 생성된 CALL_POLICIES를 따른다.
use wms_client::apis::{Error as ClientError, configuration::Configuration, wms_api};
use wms_client::models::{self, Problem, Task};
use wms_client::policy::CALL_POLICIES;

#[derive(Debug, thiserror::Error)]
pub enum WmsError {
    /// 4xx. 작업자에게 이유를 보여주고 재시도하지 않는다.
    #[error("[{status} {code}] {detail}")]
    Rejected { status: u16, code: String, detail: String },
    /// 통신 실패, 429, 5xx. 같은 요청을 다시 보내도 된다.
    #[error("WMS에 연결하지 못했습니다: {0}")]
    Unavailable(String),
    /// 스펙과 다른 응답
    #[error("응답을 읽지 못했습니다: {0}")]
    Protocol(String),
}

impl WmsError {
    pub fn code(&self) -> &str {
        if let WmsError::Rejected { code, .. } = self { code } else { "" }
    }
}

impl<T> From<ClientError<T>> for WmsError {
    fn from(error: ClientError<T>) -> Self {
        match error {
            ClientError::Reqwest(e) => WmsError::Unavailable(e.to_string()),
            ClientError::ReqwestMiddleware(e) => WmsError::Unavailable(e.to_string()),
            ClientError::Io(e) => WmsError::Unavailable(e.to_string()),
            ClientError::Serde(e) => WmsError::Protocol(e.to_string()),
            ClientError::ResponseError(r) if r.status.is_server_error() || r.status.as_u16() == 429 => WmsError::Unavailable(r.status.to_string()),
            ClientError::ResponseError(r) => match serde_json::from_str::<Problem>(&r.content) {
                Ok(p) => WmsError::Rejected { status: r.status.as_u16(), code: p.code, detail: p.detail },
                Err(_) => WmsError::Rejected { status: r.status.as_u16(), code: "UNKNOWN".into(), detail: r.content },
            },
        }
    }
}

pub struct Device {
    pub id: String,
    pub key: String,
    pub worker: String,
}

pub struct Wms {
    config: Configuration,
    device: Device,
}

impl Wms {
    pub async fn connect(base_url: &str, device: Device) -> Result<Self, WmsError> {
        let client = gateway_http::client(base_url, CALL_POLICIES);
        let config = Configuration { base_path: base_url.to_owned(), client, ..Configuration::default() };
        let mut wms = Self { config, device };
        wms.login().await?;
        Ok(wms)
    }

    /// 로그인하지 않은 채로 만든다. 연결이 끊긴 상황을 시험할 때 쓴다.
    #[cfg(test)]
    pub fn unconnected(base_url: &str, device: Device) -> Self {
        let client = gateway_http::client(base_url, CALL_POLICIES);
        Self { config: Configuration { base_path: base_url.to_owned(), client, ..Configuration::default() }, device }
    }

    async fn login(&mut self) -> Result<(), WmsError> {
        let request = models::DeviceSessionRequest::new(self.device.id.clone(), self.device.key.clone(), self.device.worker.clone());
        let session = wms_api::create_device_session(&self.config, request).await?;
        self.config.bearer_access_token = Some(session.token);
        Ok(())
    }

    /// 세션이 끝났으면 한 번만 다시 로그인하고 같은 요청을 보낸다.
    /// `request`는 두 번 불릴 수 있으므로 멱등 키를 밖에서 만들어 같은 값을 쓴다.
    async fn call<T, E>(&mut self, request: impl AsyncFn(&Configuration) -> Result<T, ClientError<E>>) -> Result<T, WmsError> {
        match request(&self.config).await.map_err(WmsError::from) {
            Err(e) if e.code() == "SESSION_EXPIRED" => {
                self.login().await?;
                Ok(request(&self.config).await?)
            }
            result => result,
        }
    }

    /// 멱등 키가 없어 정책 표가 한 번만 보낸다. 다시 보내면 작업을 두 개 맡을 수 있다. 이미 맡은 작업은 `my_tasks`로 찾는다.
    pub async fn claim_next(&mut self, types: &[models::claim_next_request::Types]) -> Result<Option<Task>, WmsError> {
        let result = self.call(async |c| wms_api::claim_next_task(c, models::ClaimNextRequest::new(types.to_vec())).await).await?;
        Ok(result.task.map(|t| *t))
    }

    pub async fn task(&mut self, task_id: &str) -> Result<Task, WmsError> {
        self.call(async |c| wms_api::get_task(c, task_id).await).await
    }

    pub async fn my_tasks(&mut self) -> Result<Vec<Task>, WmsError> {
        Ok(self.call(async |c| wms_api::list_my_tasks(c).await).await?.items)
    }

    /// 스캔을 보낸다. 응답을 못 받아 다시 보내도 scanId가 같아 한 번만 반영된다.
    pub async fn scan(&mut self, s: &models::BatchScan) -> Result<i32, WmsError> {
        let request = models::ScanRequest::new(s.scan_id.clone(), s.location_barcode.clone(), s.sku_barcode.clone(), s.quantity, s.scanned_at);
        Ok(self.call(async |c| wms_api::record_scan(c, &s.task_id, &s.scan_id, request.clone()).await).await?.remaining_quantity)
    }

    pub async fn scan_batch(&mut self, scans: &[models::BatchScan]) -> Result<Vec<models::ScanBatchItem>, WmsError> {
        let key = new_id();
        Ok(self.call(async |c| wms_api::record_scan_batch(c, &key, models::ScanBatchRequest::new(scans.to_vec())).await).await?.results)
    }

    pub async fn report_shortage(&mut self, task_id: &str, location: &str, sku_barcode: &str, missing: i32) -> Result<(), WmsError> {
        let key = new_id();
        let request = models::ShortageRequest::new(location.to_owned(), sku_barcode.to_owned(), missing);
        self.call(async |c| wms_api::report_shortage(c, task_id, &key, request.clone()).await).await
    }

    pub async fn inspect(&mut self, task_id: &str, sku_barcode: &str, grade: models::inspection_request::Grade, quantity: i32) -> Result<(), WmsError> {
        let key = new_id();
        let request = models::InspectionRequest::new(sku_barcode.to_owned(), grade, quantity);
        self.call(async |c| wms_api::record_inspection(c, task_id, &key, request.clone()).await).await
    }

    pub async fn complete(&mut self, task_id: &str) -> Result<Task, WmsError> {
        let key = new_id();
        self.call(async |c| wms_api::complete_task(c, task_id, &key).await).await
    }

    pub async fn release(&mut self, task_id: &str) -> Result<(), WmsError> {
        let key = new_id();
        self.call(async |c| wms_api::release_task(c, task_id, &key).await).await
    }

    pub async fn pack(&mut self, outbound_order_id: &str, lines: Vec<models::Line>) -> Result<models::CreatePackageResult, WmsError> {
        let key = new_id();
        self.call(async |c| wms_api::create_package(c, outbound_order_id, &key, models::PackageRequest::new(lines.clone())).await).await
    }

    pub async fn ship(&mut self, package_id: &str) -> Result<models::PackageShipment, WmsError> {
        let key = new_id();
        self.call(async |c| wms_api::ship_package(c, package_id, &key).await).await
    }
}

pub fn new_id() -> String {
    uuid::Uuid::now_v7().to_string()
}
