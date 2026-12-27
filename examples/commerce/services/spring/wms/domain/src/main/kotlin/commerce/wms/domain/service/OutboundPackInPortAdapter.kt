package commerce.wms.domain.service

import commerce.wms.domain.model.Line
import commerce.wms.domain.model.Outbound
import commerce.wms.domain.model.OutboundStatus
import commerce.wms.domain.model.TaskType
import commerce.wms.domain.model.WmsException
import commerce.wms.domain.port.inbound.OutboundPackCommandIn
import commerce.wms.domain.port.outbound.LabelIssuePort
import commerce.wms.domain.port.outbound.OutboundStorePort
import commerce.wms.domain.port.outbound.TaskStorePort
import commerce.wms.domain.port.outbound.TransactionRunPort
import commerce.wms.domain.port.outbound.WarehouseEventPublishPort
import java.time.Instant

class OutboundPackInPortAdapter(
    private val outbounds: OutboundStorePort,
    private val tasks: TaskStorePort,
    private val labels: LabelIssuePort,
    private val events: WarehouseEventPublishPort,
    private val tx: TransactionRunPort,
) : OutboundPackCommandIn {

    override fun pack(worker: String, outboundOrderId: String, lines: List<Line>): Outbound.Parcel {
        val outbound = outbounds.find(outboundOrderId) ?: throw WmsException.notFound("출고")
        outbound.parcel?.let { return it }
        requirePacked(worker, outbound, lines)
        // 외부 호출은 트랜잭션 밖에서 한다. packageId가 출고마다 정해져 있어 다시 불러도 송장은 하나다.
        val parcel = labels.issue(outbound.orderId, "pkg_" + outboundOrderId.substring("obo_".length))
        return tx.run {
            val current = outbounds.lock(outboundOrderId)!!
            current.parcel?.let { return@run it }
            val packed = current.packed(parcel)
            outbounds.update(packed)
            events.packed(packed)
            parcel
        }
    }

    private fun requirePacked(worker: String, outbound: Outbound, lines: List<Line>) {
        if (outbound.status != OutboundStatus.PACKING) {
            throw WmsException.conflict("INVALID_OUTBOUND_STATUS", "포장할 수 있는 상태가 아닙니다.")
        }
        tx.run {
            val task = tasks.lockByReference(outbound.outboundOrderId, TaskType.PACK)
                ?: throw WmsException.notFound("포장 작업")
            task.requireAssignedTo(worker, Instant.now())
            task.requireAllScanned()
        }
        if (quantities(lines) != quantities(outbound.lines)) {
            throw WmsException.rule("PACKAGE_MISMATCH", "상자에 담은 상품이 출고 상품과 다릅니다.")
        }
    }

    private fun quantities(lines: List<Line>): Map<String, Int> =
        lines.groupingBy { it.skuId }.fold(0) { sum, line -> sum + line.quantity }
}
