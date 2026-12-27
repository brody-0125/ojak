package commerce.payment.domain.port.inbound

/** 바로 끝내지 못한 결제를 뒤에서 마무리한다. */
interface ApprovalResolveCommandIn {
    /** 결과를 모르는 승인을 PG에 물어본다. */
    fun resolve()
}
