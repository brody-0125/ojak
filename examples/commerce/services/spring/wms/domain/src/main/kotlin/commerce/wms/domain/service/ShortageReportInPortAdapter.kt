package commerce.wms.domain.service

import commerce.wms.domain.model.AdjustReason
import commerce.wms.domain.model.Line
import commerce.wms.domain.model.OutboundStatus
import commerce.wms.domain.model.Sku
import commerce.wms.domain.model.Task
import commerce.wms.domain.model.TaskLine
import commerce.wms.domain.model.TaskType
import commerce.wms.domain.model.WmsException
import commerce.wms.domain.port.inbound.ShortageReportCommandIn
import commerce.wms.domain.port.outbound.OutboundStorePort
import commerce.wms.domain.port.outbound.RequestRecordPort
import commerce.wms.domain.port.outbound.StockStorePort
import commerce.wms.domain.port.outbound.TaskStorePort
import commerce.wms.domain.port.outbound.TransactionRunPort
import commerce.wms.domain.port.outbound.WarehouseEventPublishPort
import commerce.wms.domain.support.lockOrThrow
import java.time.Instant

class ShortageReportInPortAdapter(
    private val tasks: TaskStorePort,
    private val outbounds: OutboundStorePort,
    private val stocks: StockStorePort,
    private val requests: RequestRecordPort,
    private val events: WarehouseEventPublishPort,
    private val tx: TransactionRunPort,
) : ShortageReportCommandIn {

    override fun report(worker: String, requestId: String, taskId: String, location: String, barcode: String, missing: Int) {
        tx.run {
            val task = tasks.lockOrThrow(taskId)
            if (!requests.markFirst(requestId)) return@run
            task.requireAssignedTo(worker, Instant.now())
            if (task.type != TaskType.PICK) throw WmsException.rule("NOT_PICK_TASK", "피킹 작업에서만 결품을 신고할 수 있습니다.")
            val shortLine = task.line(location, barcode)
            if (missing > shortLine.remaining()) throw WmsException.rule("QUANTITY_EXCEEDED", "남은 수량보다 많습니다.")
            val outbound = outbounds.lock(task.referenceId!!)!!.without(shortLine.skuId, missing)
            val continues = outbound.status == OutboundStatus.PICKING
            outbounds.update(outbound)
            tasks.update(if (continues) task.without(shortLine, missing, Instant.now()) else task.closed())
            // 장부에는 있지만 실물이 없는 만큼 뺀다. 나머지 차이는 실사 작업이 바로잡는다.
            val book = stocks.lock(location, shortLine.skuId)
            val deduct = minOf(missing, book)
            if (deduct > 0) {
                stocks.add(location, shortLine.skuId, -deduct)
                events.stockAdjusted(shortLine.skuId, -deduct, AdjustReason.PICK_SHORTAGE)
            }
            val sku = Sku(shortLine.skuId, shortLine.skuBarcode, shortLine.skuName, location)
            tasks.insert(Task.ready(TaskType.COUNT, null, listOf(TaskLine.of(1, location, sku, book - deduct))))
            events.shortage(outbound, listOf(Line(shortLine.skuId, missing)), continues)
        }
    }
}
