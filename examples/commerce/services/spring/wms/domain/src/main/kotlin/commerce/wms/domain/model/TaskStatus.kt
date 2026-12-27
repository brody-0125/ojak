package commerce.wms.domain.model

/** CLOSED는 취소나 결품으로 더 진행하지 않는 작업이다. */
enum class TaskStatus { READY, ASSIGNED, DONE, CLOSED }
