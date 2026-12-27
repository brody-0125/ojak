package commerce.order.api.adapter

import com.fasterxml.jackson.databind.ObjectMapper
import commerce.gateway.EventJson
import commerce.order.domain.port.inbound.OrderClaimCloseCommandIn
import commerce.order.domain.port.inbound.OrderClaimOpenCommandIn
import commerce.order.domain.port.inbound.OrderDeliverCommandIn
import commerce.order.domain.port.inbound.OrderDeliveryStatusChangeCommandIn
import commerce.order.domain.port.inbound.OrderPayCommandIn
import commerce.order.domain.port.inbound.OrderPrepareCommandIn
import commerce.order.domain.port.inbound.OrderShipCommandIn
import commerce.order.domain.port.inbound.OrderShortageApplyCommandIn
import commerce.order.events.generated.ClaimCompleted
import commerce.order.events.generated.ClaimReturnApproved
import commerce.order.events.generated.PaymentCaptured
import commerce.order.events.generated.ShippingDelivered
import commerce.order.events.generated.ShippingStatusChanged
import commerce.order.events.generated.Topics
import commerce.wms.v1.OutboundShipped
import commerce.wms.v1.OutboundShortage
import commerce.wms.v1.OutboundStatusChanged
import org.springframework.kafka.annotation.KafkaListener
import org.springframework.messaging.handler.annotation.Header
import org.springframework.messaging.handler.annotation.Payload
import org.springframework.stereotype.Component

/** 메시지 타입은 여기서 끝내고 domain에는 값만 넘긴다. */
@Component
class OrderEventConsumer(
    private val payment: OrderPayCommandIn,
    private val picking: OrderPrepareCommandIn,
    private val shortage: OrderShortageApplyCommandIn,
    private val shipment: OrderShipCommandIn,
    private val deliveryStatus: OrderDeliveryStatusChangeCommandIn,
    private val delivery: OrderDeliverCommandIn,
    private val claimOpen: OrderClaimOpenCommandIn,
    private val claimClose: OrderClaimCloseCommandIn,
    private val json: ObjectMapper,
) {
    @KafkaListener(topics = [Topics.PAYMENT_CAPTURED])
    fun paymentCaptured(@Header("ce_id") id: ByteArray, @Payload body: ByteArray) {
        payment.pay(String(id), read<PaymentCaptured>(body).orderId)
    }

    @KafkaListener(topics = [Topics.WMS_OUTBOUND_STATUS_CHANGED])
    fun outboundStatusChanged(@Header("ce_id") id: ByteArray, @Payload body: ByteArray) {
        val event = OutboundStatusChanged.parseFrom(body)
        if (event.status == OutboundStatusChanged.Status.STATUS_PICKING) picking.prepare(String(id), event.orderId)
    }

    @KafkaListener(topics = [Topics.WMS_OUTBOUND_SHORTAGE])
    fun outboundShortage(@Header("ce_id") id: ByteArray, @Payload body: ByteArray) {
        val event = OutboundShortage.parseFrom(body)
        val missing = event.missingLinesList.groupingBy { it.skuId }.fold(0) { sum, line -> sum + line.quantity }
        shortage.apply(String(id), event.orderId, missing, event.continues)
    }

    @KafkaListener(topics = [Topics.WMS_OUTBOUND_SHIPPED])
    fun outboundShipped(@Header("ce_id") id: ByteArray, @Payload body: ByteArray) {
        val event = OutboundShipped.parseFrom(body)
        shipment.ship(String(id), event.orderId, event.getPackages(0).trackingNumber)
    }

    @KafkaListener(topics = [Topics.SHIPPING_STATUS_CHANGED])
    fun deliveryStatusChanged(@Header("ce_id") id: ByteArray, @Payload body: ByteArray) {
        val event = read<ShippingStatusChanged>(body)
        deliveryStatus.change(String(id), event.orderId, event.status.value)
    }

    @KafkaListener(topics = [Topics.SHIPPING_DELIVERED])
    fun delivered(@Header("ce_id") id: ByteArray, @Payload body: ByteArray) {
        val event = read<ShippingDelivered>(body)
        delivery.deliver(String(id), event.orderId, event.trackingNumber, event.deliveredAt.toInstant())
    }

    @KafkaListener(topics = [Topics.CLAIM_RETURN_APPROVED])
    fun returnApproved(@Header("ce_id") id: ByteArray, @Payload body: ByteArray) {
        val event = read<ClaimReturnApproved>(body)
        claimOpen.open(String(id), event.orderId, event.claimId)
    }

    @KafkaListener(topics = [Topics.CLAIM_COMPLETED])
    fun claimCompleted(@Header("ce_id") id: ByteArray, @Payload body: ByteArray) {
        val event = read<ClaimCompleted>(body)
        val returned = event.lines.associate { it.orderLineId to it.quantity }
        claimClose.close(String(id), event.orderId, event.claimId, returned, event.allLinesReturned)
    }

    private inline fun <reified T> read(body: ByteArray): T = EventJson.read(json, body, T::class.java)
}
