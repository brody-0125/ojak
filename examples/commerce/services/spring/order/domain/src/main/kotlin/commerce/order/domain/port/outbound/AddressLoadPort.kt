package commerce.order.domain.port.outbound

import commerce.order.domain.model.ShippingAddress

interface AddressLoadPort {
    fun load(memberId: String, addressId: String): ShippingAddress
}
