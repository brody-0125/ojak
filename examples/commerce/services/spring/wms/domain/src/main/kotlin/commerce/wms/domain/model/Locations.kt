package commerce.wms.domain.model

object Locations {
    const val RECEIVING = "RECV-01"
    const val PACKING = "PACK-01"
    const val RETURNS = "RETURN-01"
    val WORK_AREAS = setOf(RECEIVING, PACKING, RETURNS)
}
