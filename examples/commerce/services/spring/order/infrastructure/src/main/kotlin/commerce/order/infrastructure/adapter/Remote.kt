package commerce.order.infrastructure.adapter

import commerce.gateway.RemoteException
import commerce.order.domain.model.OrderException
import commerce.support.ApiException

/** 상대 서비스의 거절을 주문의 오류로 바꾼다. */
internal fun <T> remote(service: String, request: () -> T): T = try {
    RemoteException.call(service) { request() }
} catch (e: RemoteException) {
    val message = e.message.orEmpty()
    throw when (e.status()) {
        0 -> ApiException(503, e.code(), message)
        409 -> OrderException.conflict(e.code(), message)
        404, 422 -> OrderException.rule(e.code(), message)
        else -> ApiException(502, "UPSTREAM_ERROR", "$service 호출 실패: ${e.status()}")
    }
}
