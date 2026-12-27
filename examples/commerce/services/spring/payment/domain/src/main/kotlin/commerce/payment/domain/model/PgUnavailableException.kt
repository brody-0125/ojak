package commerce.payment.domain.model

/** 응답이 없거나 PG에 오류가 있어 처리 결과를 알 수 없다. */
class PgUnavailableException(message: String, cause: Throwable?) : RuntimeException(message, cause)
