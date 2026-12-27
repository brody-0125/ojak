package commerce.wms.domain.model

import java.time.Duration
import java.time.Instant
import java.util.UUID

/** referenceId는 작업 종류에 따라 입고, 출고, 반품의 ID다. COUNT에는 없다. */
data class Task(
    val taskId: String,
    val type: TaskType,
    val status: TaskStatus,
    val referenceId: String?,
    val worker: String?,
    val leaseExpiresAt: Instant?,
    val lines: List<TaskLine>,
) {
    fun assignedTo(nextWorker: String, now: Instant): Task =
        copy(status = TaskStatus.ASSIGNED, worker = nextWorker, leaseExpiresAt = now.plus(LEASE))

    fun requireAssignedTo(who: String, now: Instant) {
        if (status == TaskStatus.DONE || status == TaskStatus.CLOSED) {
            throw WmsException.conflict("TASK_CLOSED", "이미 끝난 작업입니다.")
        }
        if (who != worker) throw WmsException.conflict("TASK_ALREADY_ASSIGNED", "이 작업자에게 배정된 작업이 아닙니다.")
        if (now.isAfter(leaseExpiresAt)) throw WmsException.conflict("TASK_LEASE_EXPIRED", "작업 배정이 만료됐습니다.")
    }

    /** 위치와 바코드가 모두 맞는 줄에 수량을 더하고 배정 시간을 늘린다. */
    fun scan(location: String, barcode: String, quantity: Int, now: Instant): Task {
        val line = line(location, barcode)
        // 실사는 장부보다 많이 셀 수 있다.
        if (type != TaskType.COUNT && quantity > line.remaining()) {
            throw WmsException.rule("QUANTITY_EXCEEDED", "남은 수량보다 많습니다.")
        }
        val next = lines.map { if (it === line) it.scanned(quantity) else it }
        return copy(leaseExpiresAt = now.plus(LEASE), lines = next)
    }

    /** 결품 수량을 작업에서 뺀다. 집을 것이 없어진 줄은 지운다. */
    fun without(line: TaskLine, missing: Int, now: Instant): Task {
        val next = lines.map { if (it === line) it.without(missing) else it }.filter { it.expectedQuantity > 0 }
        return copy(leaseExpiresAt = now.plus(LEASE), lines = next)
    }

    fun line(location: String, barcode: String): TaskLine {
        val here = lines.filter { it.locationBarcode == location }
        if (here.isEmpty()) throw WmsException.rule("LOCATION_MISMATCH", "이 작업에서 가야 할 위치가 아닙니다.")
        return here.firstOrNull { it.skuBarcode == barcode }
            ?: throw WmsException.rule("SKU_MISMATCH", "이 위치에서 집을 상품이 아닙니다.")
    }

    fun requireAllScanned() {
        if (lines.any { it.remaining() > 0 }) throw WmsException.rule("TASK_INCOMPLETE", "아직 스캔하지 않은 상품이 있습니다.")
    }

    fun done(): Task = copy(status = TaskStatus.DONE, leaseExpiresAt = null)

    fun closed(): Task = copy(status = TaskStatus.CLOSED, leaseExpiresAt = null)

    fun released(): Task = copy(status = TaskStatus.READY, worker = null, leaseExpiresAt = null)

    companion object {
        internal val LEASE: Duration = Duration.ofMinutes(30)

        fun ready(type: TaskType, referenceId: String?, lines: List<TaskLine>): Task = Task(
            "tsk_" + UUID.randomUUID().toString().replace("-", ""), type, TaskStatus.READY, referenceId, null, null, lines,
        )
    }
}
