package commerce.wms.api.controller

import commerce.wms.domain.model.Grade
import commerce.wms.domain.model.Line
import commerce.wms.domain.model.ScanOutcome
import commerce.wms.domain.model.Task
import commerce.wms.domain.model.TaskLine
import commerce.wms.domain.model.TaskStatus
import commerce.wms.domain.model.TaskType
import jakarta.validation.Valid
import jakarta.validation.constraints.Min
import jakarta.validation.constraints.NotBlank
import jakarta.validation.constraints.NotEmpty
import jakarta.validation.constraints.NotNull
import java.time.Instant

data class LoginRequest(@field:NotBlank val deviceId: String?, @field:NotBlank val deviceKey: String?, @field:NotBlank val workerBadge: String?)

data class LoginResponse(val token: String, val workerBadge: String, val expiresAt: Instant)

data class TaskResponse(
    val taskId: String,
    val type: TaskType,
    val status: TaskStatus,
    val inboundOrderId: String?,
    val outboundOrderId: String?,
    val returnId: String?,
    val leaseExpiresAt: Instant?,
    val lines: List<TaskLine>,
) {
    companion object {
        fun of(task: Task): TaskResponse {
            var inbound: String? = null
            var outbound: String? = null
            var returned: String? = null
            when (task.type) {
                TaskType.RECEIVE, TaskType.PUTAWAY -> inbound = task.referenceId
                TaskType.PICK, TaskType.PACK -> outbound = task.referenceId
                TaskType.RETURN_INSPECT -> returned = task.referenceId
                TaskType.COUNT -> Unit
            }
            return TaskResponse(
                task.taskId, task.type, task.status, inbound, outbound, returned, task.leaseExpiresAt, task.lines,
            )
        }
    }
}

data class TaskListResponse(val items: List<TaskResponse>)

data class ClaimNextRequest(@field:NotEmpty val types: Set<TaskType>?)

data class ClaimNextResponse(val task: TaskResponse?)

data class ScanRequest(
    @field:NotBlank val scanId: String?,
    @field:NotBlank val locationBarcode: String?,
    @field:NotBlank val skuBarcode: String?,
    @field:NotNull @field:Min(1) val quantity: Int?,
    @field:NotNull val scannedAt: Instant?,
)

data class ScanResponse(val remainingQuantity: Int)

data class BatchScanRequest(
    @field:NotBlank val taskId: String?,
    @field:NotBlank val scanId: String?,
    @field:NotBlank val locationBarcode: String?,
    @field:NotBlank val skuBarcode: String?,
    @field:NotNull @field:Min(1) val quantity: Int?,
    @field:NotNull val scannedAt: Instant?,
)

data class ScanBatchRequest(@field:NotEmpty val scans: List<@Valid BatchScanRequest>?)

data class ScanBatchItem(val scanId: String, val status: ScanOutcome.Status, val code: String?)

data class ScanBatchResponse(val results: List<ScanBatchItem>)

data class ShortageRequest(
    @field:NotBlank val locationBarcode: String?,
    @field:NotBlank val skuBarcode: String?,
    @field:NotNull @field:Min(1) val missingQuantity: Int?,
)

data class InspectionRequest(
    @field:NotBlank val skuBarcode: String?,
    @field:NotNull val grade: Grade?,
    @field:NotNull @field:Min(1) val quantity: Int?,
)

data class LineRequest(@field:NotBlank val skuId: String?, @field:NotNull @field:Min(1) val quantity: Int?) {
    fun toLine() = Line(skuId!!, quantity!!)
}

data class PackageRequest(@field:NotEmpty val lines: List<@Valid LineRequest>?)

data class PackageResponse(val packageId: String, val trackingNumber: String, val labelZpl: String)

data class ShipResponse(val packageId: String, val shippedAt: Instant)

data class StocksResponse(val locationBarcode: String, val items: List<Line>)

data class SkuResponse(val skuId: String, val barcode: String, val name: String)
