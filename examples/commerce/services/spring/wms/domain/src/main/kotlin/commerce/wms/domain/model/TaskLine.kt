package commerce.wms.domain.model

data class TaskLine(
    val lineId: Int,
    val locationBarcode: String,
    val skuId: String,
    val skuBarcode: String,
    val skuName: String,
    val expectedQuantity: Int,
    val scannedQuantity: Int,
) {
    internal fun scanned(quantity: Int): TaskLine = copy(scannedQuantity = scannedQuantity + quantity)

    internal fun without(missing: Int): TaskLine = copy(expectedQuantity = expectedQuantity - missing)

    fun remaining(): Int = maxOf(0, expectedQuantity - scannedQuantity)

    companion object {
        fun of(lineId: Int, location: String, sku: Sku, expected: Int): TaskLine =
            TaskLine(lineId, location, sku.skuId, sku.barcode, sku.name, expected, 0)
    }
}
