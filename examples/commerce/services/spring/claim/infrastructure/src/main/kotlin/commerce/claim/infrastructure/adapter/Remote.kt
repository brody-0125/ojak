package commerce.claim.infrastructure.adapter

import commerce.claim.domain.model.ClaimException
import commerce.claim.domain.model.ServiceUnavailableException
import commerce.gateway.RemoteException
import org.slf4j.LoggerFactory

/** 상대 서비스의 거절(409)은 신청의 오류로 바꾸고, 나머지는 나중에 다시 시도할 오류로 바꾼다. */
internal fun <T> remote(service: String, request: () -> T): T = try {
    RemoteException.call(service) { request() }
} catch (e: RemoteException) {
    if (e.status() == 409) throw ClaimException.conflict(e.code(), e.message.orEmpty())
    if (e.kind() != RemoteException.Kind.UNAVAILABLE) {
        LoggerFactory.getLogger("commerce.claim.infrastructure.adapter.Remote")
            .error("{} 호출이 예상하지 못한 응답 {}로 끝났습니다.", service, e.status(), e)
    }
    throw ServiceUnavailableException(e.message, e)
}
