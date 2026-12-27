package commerce.wms.domain.service

import commerce.wms.domain.model.AdjustReason
import commerce.wms.domain.model.Grade
import commerce.wms.domain.model.InboundStatus
import commerce.wms.domain.model.Locations
import commerce.wms.domain.model.OutboundStatus
import commerce.wms.domain.model.Task
import commerce.wms.domain.model.TaskLine
import commerce.wms.domain.model.TaskStatus
import commerce.wms.domain.model.TaskType
import commerce.wms.domain.model.WmsException
import commerce.wms.domain.port.inbound.TaskCompleteCommandIn
import commerce.wms.domain.port.outbound.InboundStorePort
import commerce.wms.domain.port.outbound.OutboundStorePort
import commerce.wms.domain.port.outbound.ReturnStorePort
import commerce.wms.domain.port.outbound.SkuStorePort
import commerce.wms.domain.port.outbound.StockStorePort
import commerce.wms.domain.port.outbound.TaskStorePort
import commerce.wms.domain.port.outbound.TransactionRunPort
import commerce.wms.domain.port.outbound.WarehouseEventPublishPort
import commerce.wms.domain.support.lockOrThrow
import java.time.Instant

class TaskCompleteInPortAdapter(
    private val tasks: TaskStorePort,
    private val outbounds: OutboundStorePort,
    private val skus: SkuStorePort,
    private val stocks: StockStorePort,
    private val inbounds: InboundStorePort,
    private val returns: ReturnStorePort,
    private val events: WarehouseEventPublishPort,
    private val tx: TransactionRunPort,
) : TaskCompleteCommandIn {

    override fun complete(worker: String, taskId: String): Task = tx.run {
        val task = tasks.lockOrThrow(taskId)
        if (task.status == TaskStatus.DONE && worker == task.worker) return@run task
        task.requireAssignedTo(worker, Instant.now())
        when (task.type) {
            TaskType.RECEIVE -> received(task)
            TaskType.PUTAWAY -> stored(task)
            TaskType.PICK -> picked(task)
            TaskType.PACK -> if (outbounds.find(task.referenceId!!)!!.parcel == null) {
                throw WmsException.rule("PACKAGE_REQUIRED", "송장을 먼저 발급받아야 합니다.")
            }
            TaskType.COUNT -> counted(task)
            TaskType.RETURN_INSPECT -> inspected(task)
        }
        val done = task.done()
        tasks.update(done)
        done
    }

    /** 예정보다 적게 들어올 수 있으므로 실제로 스캔한 만큼만 적치한다. */
    private fun received(task: Task) {
        val arrived = task.lines.filter { it.scannedQuantity > 0 }
        if (arrived.isEmpty()) throw WmsException.rule("TASK_INCOMPLETE", "입고한 상품이 없습니다.")
        inbounds.update(inbounds.find(task.referenceId!!)!!.to(InboundStatus.RECEIVED))
        val lines = arrived.map {
            val sku = skus.find(it.skuId)!!
            TaskLine.of(it.lineId, sku.homeLocation, sku, it.scannedQuantity)
        }
        tasks.insert(Task.ready(TaskType.PUTAWAY, task.referenceId, lines))
    }

    private fun stored(task: Task) {
        task.requireAllScanned()
        for (line in task.lines) {
            stocks.add(line.locationBarcode, line.skuId, line.scannedQuantity)
            events.stockAdjusted(line.skuId, line.scannedQuantity, AdjustReason.INBOUND)
        }
        inbounds.update(inbounds.find(task.referenceId!!)!!.to(InboundStatus.STORED))
    }

    private fun picked(task: Task) {
        task.requireAllScanned()
        outbounds.update(outbounds.lock(task.referenceId!!)!!.to(OutboundStatus.PACKING))
        val lines = task.lines.map { it.copy(locationBarcode = Locations.PACKING, scannedQuantity = 0) }
        tasks.insert(Task.ready(TaskType.PACK, task.referenceId, lines))
    }

    private fun counted(task: Task) {
        for (line in task.lines) {
            val delta = line.scannedQuantity - stocks.lock(line.locationBarcode, line.skuId)
            if (delta == 0) continue
            stocks.add(line.locationBarcode, line.skuId, delta)
            events.stockAdjusted(line.skuId, delta, AdjustReason.COUNT)
        }
    }

    private fun inspected(task: Task) {
        task.requireAllScanned()
        val receipt = returns.find(task.referenceId!!)!!
        for (line in receipt.inspected) {
            if (line.grade != Grade.RESTOCK) continue
            stocks.add(skus.find(line.skuId)!!.homeLocation, line.skuId, line.quantity)
            events.stockAdjusted(line.skuId, line.quantity, AdjustReason.RETURN_RESTOCK)
        }
        events.returnInspected(receipt)
    }
}
