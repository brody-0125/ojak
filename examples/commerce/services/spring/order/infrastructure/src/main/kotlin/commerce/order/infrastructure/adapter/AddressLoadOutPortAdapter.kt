package commerce.order.infrastructure.adapter

import commerce.order.domain.model.ShippingAddress
import commerce.order.domain.port.outbound.AddressLoadPort
import commerce.order.infrastructure.client.member.generated.apis.MemberApi
import org.springframework.stereotype.Component

@Component
class AddressLoadOutPortAdapter(private val api: MemberApi) : AddressLoadPort {
    override fun load(memberId: String, addressId: String): ShippingAddress {
        val address = remote("member") { api.getAddress(memberId, addressId) }
        return ShippingAddress(address.recipient, address.phone, address.postalCode, address.line1, address.line2)
    }
}
