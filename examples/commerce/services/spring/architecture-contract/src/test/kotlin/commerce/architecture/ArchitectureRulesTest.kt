package commerce.architecture

import com.lemonappdev.konsist.api.Konsist
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.DynamicTest
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.TestFactory
import org.junit.jupiter.api.io.TempDir
import java.io.File

/** 규칙마다 일부러 어긴 코드를 만들어, 그 규칙만 실패하는지 확인한다. */
class ArchitectureRulesTest {
    @TempDir
    lateinit var directory: File

    private val inPort = "domain/port/inbound/OrderPayCommandIn.kt" to "interface OrderPayCommandIn { fun pay() }"
    private val outPort = "domain/port/outbound/OrderStorePort.kt" to "interface OrderStorePort { fun save() }"
    private val inAdapter = "domain/service/OrderPayInPortAdapter.kt" to
        "class OrderPayInPortAdapter : OrderPayCommandIn { override fun pay() = Unit }"
    private val outAdapter = "infrastructure/repository/OrderStoreOutPortAdapter.kt" to
        "class OrderStoreOutPortAdapter : OrderStorePort { override fun save() = Unit }"
    private val valid = listOf(inPort, outPort, inAdapter, outAdapter)

    /** 규칙 번호(ArchitectureRules.all의 순서)와 그 규칙을 어기는 파일 */
    private val violations = listOf(
        0 to ("domain/util/Money.kt" to "class Money"),
        1 to ("domain/model/Money.kt" to "import org.springframework.stereotype.Component\n@Component class Money"),
        2 to ("domain/port/inbound/OrderCancelCommandIn.kt" to "interface OrderCancelCommandIn { fun cancel(); fun undo() }"),
        2 to ("domain/port/inbound/PayUseCase.kt" to "interface PayUseCase { fun pay() }"),
        3 to ("domain/port/outbound/OrderRepository.kt" to "interface OrderRepository { fun save() }"),
        4 to ("domain/service/OrderService.kt" to "class OrderService"),
        5 to ("domain/service/PayService.kt" to "class PayService : OrderPayCommandIn { override fun pay() = Unit }"),
        6 to (
            "infrastructure/repository/OrderJooqRepository.kt" to
                "class OrderJooqRepository : OrderStorePort { override fun save() = Unit }"
            ),
        6 to (
            "infrastructure/repository/OrderLoadOutPortAdapter.kt" to
                "class OrderLoadOutPortAdapter : OrderLoadPort, OrderStorePort"
            ),
        7 to (
            "domain/service/OrderPayInPortAdapter.kt" to
                "import org.springframework.transaction.annotation.Transactional\n" +
                "class OrderPayInPortAdapter : OrderPayCommandIn { @Transactional override fun pay() = Unit }"
            ),
        8 to (
            "infrastructure/repository/Query.kt" to
                "import org.springframework.jdbc.core.simple.JdbcClient\nclass Query(val jdbc: JdbcClient)"
            ),
        9 to (
            "api/controller/OrderController.kt" to
                "import shop.order.infrastructure.repository.OrderStoreOutPortAdapter\nclass OrderController"
            ),
    )

    private fun broken(files: List<Pair<String, String>>, root: File): List<Int> {
        files.forEach { (path, code) ->
            val file = root.resolve("src/main/kotlin/shop/order/$path")
            file.parentFile.mkdirs()
            val name = "shop.order." + path.substringBeforeLast('/').replace('/', '.')
            file.writeText("package $name\n\n$code\n")
        }
        val scanned = Konsist.scopeFromExternalDirectory(root.path).files
        return ArchitectureRules.all.indices.filter { ArchitectureRules.all[it].violations(scanned).isNotEmpty() }
    }

    @Test
    fun `규칙을 지킨 코드는 통과한다`() {
        assertEquals(emptyList<Int>(), broken(valid, directory))
    }

    @TestFactory
    fun `규칙을 어기면 그 규칙이 실패한다`(): List<DynamicTest> = violations.mapIndexed { index, (rule, violation) ->
        DynamicTest.dynamicTest("${ArchitectureRules.all[rule].name}: ${violation.first}") {
            val files = valid.filterNot { it.first == violation.first } + violation
            val broken = broken(files, directory.resolve("case$index"))
            // domain에 Spring을 참조하면 domain 의존성 규칙도 함께 실패한다.
            assertEquals(true, rule in broken) { "실패한 규칙: $broken" }
        }
    }
}
