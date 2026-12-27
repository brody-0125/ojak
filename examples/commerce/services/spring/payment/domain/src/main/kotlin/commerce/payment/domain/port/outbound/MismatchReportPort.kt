package commerce.payment.domain.port.outbound

/** PG와 다른 거래를 담당자가 확인하도록 남긴다. 같은 거래는 한 번만 남긴다. */
interface MismatchReportPort {
    fun report(pgTransactionId: String, detail: String)
}
