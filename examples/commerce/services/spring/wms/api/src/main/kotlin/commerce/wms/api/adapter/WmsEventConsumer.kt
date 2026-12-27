package commerce.wms.api.adapter

import com.fasterxml.jackson.databind.ObjectMapper
import commerce.gateway.EventJson
import commerce.wms.domain.model.Line
import commerce.wms.domain.model.SkuInfo
import commerce.wms.domain.port.inbound.OutboundCreateCommandIn
import commerce.wms.domain.port.inbound.ReturnReceiveCommandIn
import commerce.wms.domain.port.inbound.SkuSaveCommandIn
import commerce.wms.events.generated.CatalogProductChanged
import commerce.wms.events.generated.ClaimReturnApproved
import commerce.wms.events.generated.OrderConfirmed
import commerce.wms.events.generated.Topics
import org.springframework.kafka.annotation.KafkaListener
import org.springframework.messaging.handler.annotation.Header
import org.springframework.messaging.handler.annotation.Payload
import org.springframework.stereotype.Component

/** 생성된 메시지 타입을 여기서 끝내고 domain에는 값만 넘긴다. */
@Component
class WmsEventConsumer(
    private val skuSave: SkuSaveCommandIn,
    private val outboundCreate: OutboundCreateCommandIn,
    private val returnReceive: ReturnReceiveCommandIn,
    private val json: ObjectMapper,
) {
    @KafkaListener(topics = [Topics.CATALOG_PRODUCT_CHANGED])
    fun productChanged(@Header("ce_id") id: ByteArray, @Payload body: ByteArray) {
        val skus = requireNotNull(EventJson.read(json, body, CatalogProductChanged::class.java).skus)
        skuSave.save(String(id), skus.map { SkuInfo(it.skuId, it.barcode, it.name) })
    }

    @KafkaListener(topics = [Topics.ORDER_CONFIRMED])
    fun orderConfirmed(@Header("ce_id") id: ByteArray, @Payload body: ByteArray) {
        val event = EventJson.read(json, body, OrderConfirmed::class.java)
        val lines = requireNotNull(event.lines).map { Line(it.skuId, it.quantity) }
        outboundCreate.create(String(id), event.orderId, lines)
    }

    @KafkaListener(topics = [Topics.CLAIM_RETURN_APPROVED])
    fun returnApproved(@Header("ce_id") id: ByteArray, @Payload body: ByteArray) {
        val event = EventJson.read(json, body, ClaimReturnApproved::class.java)
        val lines = requireNotNull(event.lines).map { Line(it.skuId, it.quantity) }
        returnReceive.receive(String(id), event.claimId, event.orderId, lines)
    }
}
