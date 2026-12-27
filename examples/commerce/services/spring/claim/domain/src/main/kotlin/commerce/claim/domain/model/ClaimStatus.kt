package commerce.claim.domain.model

/** 취소는 REQUESTED에서 바로 끝난다. 반품은 APPROVED(회수 중), REFUNDING(환불 중)을 거친다. */
enum class ClaimStatus {
    REQUESTED, APPROVED, INSPECTED, REFUNDING, COMPLETED, REJECTED;

    fun open(): Boolean = this != COMPLETED && this != REJECTED
}
