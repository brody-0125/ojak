package commerce.wms.infrastructure.messaging

import com.google.protobuf.MessageLite
import com.google.protobuf.Timestamp
import commerce.support.Outbox
import commerce.wms.domain.model.AdjustReason
import commerce.wms.domain.model.Line
import commerce.wms.domain.model.Outbound
import commerce.wms.domain.model.ReturnReceipt
import commerce.wms.domain.port.outbound.WarehouseEventPublishPort
import commerce.wms.events.generated.Topics
import commerce.wms.v1.OutboundShipped
import commerce.wms.v1.OutboundShortage
import commerce.wms.v1.OutboundStatusChanged
import commerce.wms.v1.ReturnInspected
import commerce.wms.v1.StockAdjusted
import java.time.Instant
import org.springframework.stereotype.Component

/** 메시지 구조의 기준은 specs/proto다. 재고 이벤트의 키는 상품, 나머지는 주문이다. */
@Component
class WarehouseEventPublishOutPortAdapter(private val outbox: Outbox) : WarehouseEventPublishPort {
    override fun stockAdjusted(skuId: String, delta: Int, reason: AdjustReason) {
        val message = StockAdjusted.newBuilder()
            .setSkuId(skuId)
            .setQuantityDelta(delta)
            .setReason(StockAdjusted.Reason.valueOf("REASON_$reason"))
            .setWarehouseId(WAREHOUSE_ID)
            .setAdjustedAt(now())
            .build()
        append(Topics.WMS_STOCK_ADJUSTED, skuId, message)
    }

    override fun pickingStarted(outbound: Outbound) {
        statusChanged(outbound, OutboundStatusChanged.Status.STATUS_PICKING)
    }

    override fun packed(outbound: Outbound) {
        statusChanged(outbound, OutboundStatusChanged.Status.STATUS_PACKED)
    }

    private fun statusChanged(outbound: Outbound, status: OutboundStatusChanged.Status) {
        val message = OutboundStatusChanged.newBuilder()
            .setOutboundOrderId(outbound.outboundOrderId)
            .setOrderId(outbound.orderId)
            .setStatus(status)
            .setChangedAt(now())
            .build()
        append(Topics.WMS_OUTBOUND_STATUS_CHANGED, outbound.orderId, message)
    }

    override fun shortage(outbound: Outbound, missing: List<Line>, continues: Boolean) {
        val message = OutboundShortage.newBuilder()
            .setOutboundOrderId(outbound.outboundOrderId)
            .setOrderId(outbound.orderId)
            .setConfirmedAt(now())
            .setContinues(continues)
        missing.forEach {
            message.addMissingLines(OutboundShortage.MissingLine.newBuilder().setSkuId(it.skuId).setQuantity(it.quantity))
        }
        append(Topics.WMS_OUTBOUND_SHORTAGE, outbound.orderId, message.build())
    }

    override fun shipped(outbound: Outbound) {
        val value = outbound.parcel!!
        val parcel = OutboundShipped.Package.newBuilder()
            .setPackageId(value.packageId)
            .setTrackingNumber(value.trackingNumber)
        outbound.lines.forEach {
            parcel.addLines(OutboundShipped.Line.newBuilder().setSkuId(it.skuId).setQuantity(it.quantity))
        }
        val message = OutboundShipped.newBuilder()
            .setOutboundOrderId(outbound.outboundOrderId)
            .setOrderId(outbound.orderId)
            .setWarehouseId(WAREHOUSE_ID)
            .addPackages(parcel)
            .setShippedAt(timestamp(outbound.shippedAt!!))
            .build()
        append(Topics.WMS_OUTBOUND_SHIPPED, outbound.orderId, message)
    }

    override fun returnInspected(receipt: ReturnReceipt) {
        val message = ReturnInspected.newBuilder()
            .setClaimId(receipt.claimId)
            .setOrderId(receipt.orderId)
            .setInspectedAt(now())
        receipt.inspected.forEach {
            message.addLines(
                ReturnInspected.InspectedLine.newBuilder()
                    .setSkuId(it.skuId)
                    .setQuantity(it.quantity)
                    .setGrade(ReturnInspected.Grade.valueOf("GRADE_${it.grade}")),
            )
        }
        append(Topics.WMS_RETURN_INSPECTED, receipt.orderId, message.build())
    }

    private fun append(topic: String, key: String, message: MessageLite) {
        outbox.append(topic, key, message.toByteArray())
    }

    private fun now(): Timestamp = timestamp(Instant.now())

    private fun timestamp(instant: Instant): Timestamp =
        Timestamp.newBuilder().setSeconds(instant.epochSecond).setNanos(instant.nano).build()

    private companion object {
        const val WAREHOUSE_ID = "WH-01"
    }
}
