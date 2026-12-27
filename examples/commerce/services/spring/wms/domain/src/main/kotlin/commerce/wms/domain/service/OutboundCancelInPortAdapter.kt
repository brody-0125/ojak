package commerce.wms.domain.service

import commerce.wms.domain.model.OutboundStatus
import commerce.wms.domain.model.TaskType
import commerce.wms.domain.model.WmsException
import commerce.wms.domain.port.inbound.OutboundCancelCommandIn
import commerce.wms.domain.port.outbound.OutboundStorePort
import commerce.wms.domain.port.outbound.TaskStorePort
import commerce.wms.domain.port.outbound.TransactionRunPort

class OutboundCancelInPortAdapter(
    private val outbounds: OutboundStorePort,
    private val tasks: TaskStorePort,
    private val tx: TransactionRunPort,
) : OutboundCancelCommandIn {

    override fun cancelByOrder(orderId: String) {
        tx.run {
            outbounds.lockOrder(orderId)
            val found = outbounds.findByOrder(orderId)
            if (found == null) {
                outbounds.markCancelled(orderId)
                return@run
            }
            // 단말의 작업 배정과 겹치지 않도록 작업을 먼저 잠근 뒤 상태를 다시 읽는다.
            val id = found.outboundOrderId
            val pick = tasks.lockByReference(id, TaskType.PICK)!!
            val outbound = outbounds.lock(id)!!
            if (outbound.status == OutboundStatus.CANCELLED) return@run
            if (outbound.status != OutboundStatus.RECEIVED) {
                throw WmsException.conflict("PICKING_STARTED", "피킹을 시작해 취소할 수 없습니다.")
            }
            outbounds.update(outbound.to(OutboundStatus.CANCELLED))
            tasks.update(pick.closed())
        }
    }
}
