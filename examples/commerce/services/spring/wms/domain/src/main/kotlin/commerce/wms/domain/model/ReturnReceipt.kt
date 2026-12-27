package commerce.wms.domain.model

data class ReturnReceipt(val returnId: String, val claimId: String, val orderId: String, val inspected: List<Inspected>) {
    data class Inspected(val skuId: String, val quantity: Int, val grade: Grade)

    fun with(line: Inspected): ReturnReceipt = copy(inspected = inspected + line)
}
