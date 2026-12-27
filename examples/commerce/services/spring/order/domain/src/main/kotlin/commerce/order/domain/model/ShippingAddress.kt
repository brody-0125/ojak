package commerce.order.domain.model

data class ShippingAddress(val recipient: String, val phone: String, val postalCode: String, val line1: String, val line2: String?)
