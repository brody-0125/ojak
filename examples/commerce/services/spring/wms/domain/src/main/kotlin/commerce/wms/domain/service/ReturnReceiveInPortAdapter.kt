package commerce.wms.domain.service

import commerce.wms.domain.model.Line
import commerce.wms.domain.model.Locations
import commerce.wms.domain.model.ReturnReceipt
import commerce.wms.domain.model.Task
import commerce.wms.domain.model.TaskType
import commerce.wms.domain.port.inbound.ReturnReceiveCommandIn
import commerce.wms.domain.port.outbound.EventRecordPort
import commerce.wms.domain.port.outbound.ReturnStorePort
import commerce.wms.domain.port.outbound.TaskStorePort
import commerce.wms.domain.port.outbound.TransactionRunPort
import commerce.wms.domain.support.TaskLineBuilder

class ReturnReceiveInPortAdapter(
    private val returns: ReturnStorePort,
    private val tasks: TaskStorePort,
    private val taskLines: TaskLineBuilder,
    private val processed: EventRecordPort,
    private val tx: TransactionRunPort,
) : ReturnReceiveCommandIn {

    override fun receive(eventId: String, claimId: String, orderId: String, lines: List<Line>) {
        tx.run {
            if (!processed.markFirst(eventId)) return@run
            val receipt = ReturnReceipt("ret_$claimId", claimId, orderId, emptyList())
            returns.save(receipt)
            val taskLines = this.taskLines.build(lines) { Locations.RETURNS }
            tasks.insert(Task.ready(TaskType.RETURN_INSPECT, receipt.returnId, taskLines))
        }
    }
}
