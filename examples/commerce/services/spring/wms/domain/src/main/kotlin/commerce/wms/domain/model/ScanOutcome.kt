package commerce.wms.domain.model

data class ScanOutcome(val scanId: String, val status: Status, val code: String?, val remainingQuantity: Int) {
    enum class Status { ACCEPTED, REJECTED, NEEDS_REVIEW }
}
