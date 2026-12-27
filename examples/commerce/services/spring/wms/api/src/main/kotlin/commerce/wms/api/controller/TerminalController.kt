package commerce.wms.api.controller

import commerce.support.AllowCallers
import commerce.wms.domain.model.DeviceSession
import commerce.wms.domain.model.Scan
import commerce.wms.domain.port.inbound.DeviceLoginCommandIn
import commerce.wms.domain.port.inbound.MyTaskListQueryIn
import commerce.wms.domain.port.inbound.OutboundPackCommandIn
import commerce.wms.domain.port.inbound.PackageShipCommandIn
import commerce.wms.domain.port.inbound.ReturnInspectCommandIn
import commerce.wms.domain.port.inbound.ScanBatchSubmitCommandIn
import commerce.wms.domain.port.inbound.ShortageReportCommandIn
import commerce.wms.domain.port.inbound.SkuGetQueryIn
import commerce.wms.domain.port.inbound.StockListQueryIn
import commerce.wms.domain.port.inbound.TaskClaimNextCommandIn
import commerce.wms.domain.port.inbound.TaskCompleteCommandIn
import commerce.wms.domain.port.inbound.TaskGetQueryIn
import commerce.wms.domain.port.inbound.TaskReleaseCommandIn
import commerce.wms.domain.port.inbound.TaskScanCommandIn
import jakarta.validation.Valid
import org.springframework.http.HttpStatus
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestHeader
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.ResponseStatus
import org.springframework.web.bind.annotation.RestController

/** 러스트 단말이 부르는 API. 게이트웨이가 단말의 토큰을 확인하고 보낸 요청만 받는다. */
@RestController
@AllowCallers("auth-gateway")
@RequestMapping("/api/v1")
class TerminalController(
    private val deviceLogin: DeviceLoginCommandIn,
    private val myTaskList: MyTaskListQueryIn,
    private val taskClaimNext: TaskClaimNextCommandIn,
    private val taskGet: TaskGetQueryIn,
    private val taskScan: TaskScanCommandIn,
    private val scanBatchSubmit: ScanBatchSubmitCommandIn,
    private val shortageReport: ShortageReportCommandIn,
    private val returnInspect: ReturnInspectCommandIn,
    private val taskComplete: TaskCompleteCommandIn,
    private val taskRelease: TaskReleaseCommandIn,
    private val outboundPack: OutboundPackCommandIn,
    private val packageShip: PackageShipCommandIn,
    private val stockList: StockListQueryIn,
    private val skuGet: SkuGetQueryIn,
) {
    @PostMapping("/device-sessions")
    @ResponseStatus(HttpStatus.CREATED)
    fun login(@Valid @RequestBody request: LoginRequest): LoginResponse {
        val (token, session) = deviceLogin.login(request.deviceId!!, request.deviceKey!!, request.workerBadge!!)
        return LoginResponse(token.value, session.workerBadge, session.expiresAt)
    }

    @GetMapping("/tasks")
    fun myTasks(device: DeviceSession): TaskListResponse =
        TaskListResponse(myTaskList.list(device.workerBadge).map(TaskResponse::of))

    @PostMapping("/tasks/claim-next")
    fun claimNext(device: DeviceSession, @Valid @RequestBody request: ClaimNextRequest): ClaimNextResponse =
        ClaimNextResponse(taskClaimNext.claimNext(device.workerBadge, request.types!!)?.let(TaskResponse::of))

    @GetMapping("/tasks/{taskId}")
    fun task(device: DeviceSession, @PathVariable taskId: String): TaskResponse = TaskResponse.of(taskGet.get(taskId))

    @PostMapping("/tasks/{taskId}/scans")
    fun scan(
        device: DeviceSession,
        @PathVariable taskId: String,
        @RequestHeader("Idempotency-Key") key: String,
        @Valid @RequestBody request: ScanRequest,
    ): ScanResponse {
        val scan = Scan(
            taskId,
            request.scanId!!,
            request.locationBarcode!!,
            request.skuBarcode!!,
            request.quantity!!,
            request.scannedAt!!,
        )
        return ScanResponse(taskScan.scan(device.workerBadge, scan).remainingQuantity)
    }

    @PostMapping("/scan-batches")
    fun scanBatch(
        device: DeviceSession,
        @RequestHeader("Idempotency-Key") key: String,
        @Valid @RequestBody request: ScanBatchRequest,
    ): ScanBatchResponse {
        val scans = request.scans!!.map {
            Scan(it.taskId!!, it.scanId!!, it.locationBarcode!!, it.skuBarcode!!, it.quantity!!, it.scannedAt!!)
        }
        val results = scanBatchSubmit.submit(device.workerBadge, scans)
        return ScanBatchResponse(results.map { ScanBatchItem(it.scanId, it.status, it.code) })
    }

    @PostMapping("/tasks/{taskId}/shortages")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun shortage(
        device: DeviceSession,
        @PathVariable taskId: String,
        @RequestHeader("Idempotency-Key") key: String,
        @Valid @RequestBody request: ShortageRequest,
    ) {
        shortageReport.report(
            device.workerBadge,
            key,
            taskId,
            request.locationBarcode!!,
            request.skuBarcode!!,
            request.missingQuantity!!,
        )
    }

    @PostMapping("/tasks/{taskId}/inspections")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun inspect(
        device: DeviceSession,
        @PathVariable taskId: String,
        @RequestHeader("Idempotency-Key") key: String,
        @Valid @RequestBody request: InspectionRequest,
    ) {
        returnInspect.inspect(device.workerBadge, key, taskId, request.skuBarcode!!, request.grade!!, request.quantity!!)
    }

    @PostMapping("/tasks/{taskId}/complete")
    fun complete(
        device: DeviceSession,
        @PathVariable taskId: String,
        @RequestHeader("Idempotency-Key") key: String,
    ): TaskResponse = TaskResponse.of(taskComplete.complete(device.workerBadge, taskId))

    @PostMapping("/tasks/{taskId}/release")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun release(device: DeviceSession, @PathVariable taskId: String, @RequestHeader("Idempotency-Key") key: String) {
        taskRelease.release(device.workerBadge, taskId)
    }

    @PostMapping("/outbound-orders/{outboundOrderId}/packages")
    @ResponseStatus(HttpStatus.CREATED)
    fun pack(
        device: DeviceSession,
        @PathVariable outboundOrderId: String,
        @RequestHeader("Idempotency-Key") key: String,
        @Valid @RequestBody request: PackageRequest,
    ): PackageResponse {
        val lines = request.lines!!.map { it.toLine() }
        val parcel = outboundPack.pack(device.workerBadge, outboundOrderId, lines)
        return PackageResponse(parcel.packageId, parcel.trackingNumber, parcel.labelZpl)
    }

    @PostMapping("/packages/{packageId}/ship")
    fun ship(
        device: DeviceSession,
        @PathVariable packageId: String,
        @RequestHeader("Idempotency-Key") key: String,
    ): ShipResponse = ShipResponse(packageId, packageShip.ship(packageId).shippedAt!!)

    @GetMapping("/locations/{barcode}/stocks")
    fun stocks(device: DeviceSession, @PathVariable barcode: String): StocksResponse =
        StocksResponse(barcode, stockList.list(barcode))

    @GetMapping("/skus/by-barcode/{barcode}")
    fun sku(device: DeviceSession, @PathVariable barcode: String): SkuResponse {
        val sku = skuGet.getByBarcode(barcode)
        return SkuResponse(sku.skuId, sku.barcode, sku.name)
    }
}
