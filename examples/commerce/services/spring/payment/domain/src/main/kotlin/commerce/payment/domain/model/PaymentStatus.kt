package commerce.payment.domain.model

/** CONFIRMING은 PG에 승인을 요청했지만 결과를 아직 모르는 상태다. */
enum class PaymentStatus { READY, CONFIRMING, CAPTURED, CANCELLED, REFUNDED, PARTIALLY_REFUNDED }
