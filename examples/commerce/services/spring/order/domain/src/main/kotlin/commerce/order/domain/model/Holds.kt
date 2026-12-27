package commerce.order.domain.model

/** 다른 서비스에 잡아 둔 예약. 쿠폰과 적립금은 쓰지 않으면 null이다. */
data class Holds(val reservationId: String, val couponHoldId: String?, val pointHoldId: String?)
