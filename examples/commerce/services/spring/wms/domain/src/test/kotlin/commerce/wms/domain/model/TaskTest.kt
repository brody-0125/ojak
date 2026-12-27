package commerce.wms.domain.model

import java.time.Duration
import java.time.Instant
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Test

class TaskTest {
    private fun assigned(type: TaskType): Task =
        Task.ready(type, "ref", listOf(TaskLine.of(1, "A-01-01", MOUSE, 2))).assignedTo("W1", NOW)

    private fun code(work: () -> Unit): String = assertThrows(WmsException::class.java) { work() }.code

    @Test
    fun `스캔하면 남은 수량이 줄고 배정이 늘어난다`() {
        val next = assigned(TaskType.PICK).scan("A-01-01", "8801234567890", 1, NOW.plusSeconds(60))
        assertEquals(1, next.lines.first().remaining())
        assertEquals(NOW.plusSeconds(60).plus(Duration.ofMinutes(30)), next.leaseExpiresAt)
    }

    @Test
    fun `다른 위치와 상품과 초과 수량을 거절한다`() {
        val task = assigned(TaskType.PICK)
        assertEquals("LOCATION_MISMATCH", code { task.scan("B-01-01", "8801234567890", 1, NOW) })
        assertEquals("SKU_MISMATCH", code { task.scan("A-01-01", "000", 1, NOW) })
        assertEquals("QUANTITY_EXCEEDED", code { task.scan("A-01-01", "8801234567890", 3, NOW) })
    }

    @Test
    fun `결품을 빼고 남은 상품만 출고한다`() {
        val keyboard = Sku("SKU-20001", "8809876543210", "키보드", "A-01-02")
        val lines = listOf(TaskLine.of(1, "A-01-01", MOUSE, 2), TaskLine.of(2, "A-01-02", keyboard, 1))
        val task = Task.ready(TaskType.PICK, "obo_1", lines).assignedTo("W1", NOW)
        val left = task.without(task.lines.first(), 2, NOW)
        assertEquals(listOf("SKU-20001"), left.lines.map { it.skuId })
        val picking = Outbound.received("obo_1", "o", listOf(Line("SKU-10023", 2), Line("SKU-20001", 1)))
            .to(OutboundStatus.PICKING)
        val partial = picking.without("SKU-10023", 2)
        assertEquals(listOf(Line("SKU-20001", 1)), partial.lines)
        assertEquals(OutboundStatus.PICKING, partial.status)
        assertEquals(OutboundStatus.SHORTAGE, partial.without("SKU-20001", 1).status)
    }

    @Test
    fun `실사는 장부보다 많이 셀 수 있다`() {
        val counted = assigned(TaskType.COUNT).scan("A-01-01", "8801234567890", 5, NOW)
        assertEquals(5, counted.lines.first().scannedQuantity)
    }

    @Test
    fun `배정이 만료되거나 다른 작업자면 거절한다`() {
        val task = assigned(TaskType.PICK)
        assertEquals("TASK_LEASE_EXPIRED", code { task.requireAssignedTo("W1", NOW.plus(Duration.ofMinutes(31))) })
        assertEquals("TASK_ALREADY_ASSIGNED", code { task.requireAssignedTo("W2", NOW) })
        assertEquals("TASK_CLOSED", code { task.done().requireAssignedTo("W1", NOW) })
    }

    private companion object {
        val NOW: Instant = Instant.parse("2026-12-24T10:00:00Z")
        val MOUSE = Sku("SKU-10023", "8801234567890", "무선 마우스", "A-01-01")
    }
}
