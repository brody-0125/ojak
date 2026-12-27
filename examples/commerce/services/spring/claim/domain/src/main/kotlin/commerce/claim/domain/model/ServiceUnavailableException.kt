package commerce.claim.domain.model

/** 다른 서비스가 응답하지 않았다. 요청이 처리됐는지 알 수 없으므로 다시 시도해야 한다. */
class ServiceUnavailableException(message: String?, cause: Throwable) : RuntimeException(message, cause)
