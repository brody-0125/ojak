package commerce.wms.infrastructure.adapter

import commerce.gateway.RemoteException
import commerce.support.ApiException
import commerce.wms.domain.model.Outbound
import commerce.wms.domain.port.outbound.LabelIssuePort
import commerce.wms.infrastructure.client.order.generated.apis.OrderApi
import commerce.wms.infrastructure.client.shipping.generated.apis.ShippingApi
import commerce.wms.infrastructure.client.shipping.generated.models.ShipmentRequest
import org.springframework.stereotype.Component

/** 배송지는 저장하지 않고 송장을 만들 때만 order에서 읽는다. */
@Component
class LabelIssueOutPortAdapter(private val orders: OrderApi, private val shipping: ShippingApi) : LabelIssuePort {
    override fun issue(orderId: String, packageId: String): Outbound.Parcel {
        try {
            val address = RemoteException.call("order") { orders.getShippingAddress(orderId) }
            val request = ShipmentRequest(
                orderId = orderId,
                packageId = packageId,
                recipient = address.recipient,
                phone = address.phone,
                postalCode = address.postalCode,
                line1 = address.line1,
                line2 = address.line2,
            )
            val shipment = RemoteException.call("shipping") { shipping.createShipment(packageId, request) }
            return Outbound.Parcel(packageId, shipment.trackingNumber, shipment.labelZpl)
        } catch (e: RemoteException) {
            // 단말은 5xx를 받으면 같은 요청을 다시 보낸다.
            throw ApiException(503, "LABEL_UNAVAILABLE", "송장을 발급받지 못했습니다.")
        }
    }
}
