package commerce.wms.domain.port.outbound

import commerce.wms.domain.model.Outbound

/** 주문의 배송지로 송장을 발급받는다. 같은 packageId로 다시 불러도 송장은 하나다. */
interface LabelIssuePort {
    fun issue(orderId: String, packageId: String): Outbound.Parcel
}
