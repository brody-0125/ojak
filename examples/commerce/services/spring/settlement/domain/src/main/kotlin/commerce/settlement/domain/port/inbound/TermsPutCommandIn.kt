package commerce.settlement.domain.port.inbound

import commerce.settlement.domain.model.Terms

interface TermsPutCommandIn {
    /** 이미 정산한 판매에 적용되는 수수료율은 바꿀 수 없다. 같은 값으로 다시 등록하는 것은 허용한다. */
    fun put(terms: Terms): Terms
}
