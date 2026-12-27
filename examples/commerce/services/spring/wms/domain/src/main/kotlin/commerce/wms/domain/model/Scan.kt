package commerce.wms.domain.model

import java.time.Instant

data class Scan(
    val taskId: String,
    val scanId: String,
    val locationBarcode: String,
    val skuBarcode: String,
    val quantity: Int,
    val scannedAt: Instant,
)
