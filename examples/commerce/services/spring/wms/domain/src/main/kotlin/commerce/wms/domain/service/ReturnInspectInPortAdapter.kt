package commerce.wms.domain.service

import commerce.wms.domain.model.Grade
import commerce.wms.domain.model.Locations
import commerce.wms.domain.model.ReturnReceipt
import commerce.wms.domain.model.TaskType
import commerce.wms.domain.model.WmsException
import commerce.wms.domain.port.inbound.ReturnInspectCommandIn
import commerce.wms.domain.port.outbound.RequestRecordPort
import commerce.wms.domain.port.outbound.ReturnStorePort
import commerce.wms.domain.port.outbound.TaskStorePort
import commerce.wms.domain.port.outbound.TransactionRunPort
import commerce.wms.domain.support.lockOrThrow
import java.time.Instant

class ReturnInspectInPortAdapter(
    private val tasks: TaskStorePort,
    private val returns: ReturnStorePort,
    private val requests: RequestRecordPort,
    private val tx: TransactionRunPort,
) : ReturnInspectCommandIn {

    override fun inspect(worker: String, requestId: String, taskId: String, barcode: String, grade: Grade, quantity: Int) {
        tx.run {
            val task = tasks.lockOrThrow(taskId)
            if (!requests.markFirst(requestId)) return@run
            val now = Instant.now()
            task.requireAssignedTo(worker, now)
            if (task.type != TaskType.RETURN_INSPECT) throw WmsException.rule("NOT_INSPECT_TASK", "반품 검수 작업이 아닙니다.")
            tasks.update(task.scan(Locations.RETURNS, barcode, quantity, now))
            val receipt = returns.find(task.referenceId!!)!!
            val skuId = task.line(Locations.RETURNS, barcode).skuId
            returns.save(receipt.with(ReturnReceipt.Inspected(skuId, quantity, grade)))
        }
    }
}
