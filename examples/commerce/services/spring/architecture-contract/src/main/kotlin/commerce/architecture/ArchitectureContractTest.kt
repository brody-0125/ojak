package commerce.architecture

import com.lemonappdev.konsist.api.Konsist
import com.lemonappdev.konsist.api.declaration.KoFileDeclaration
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.DynamicTest
import org.junit.jupiter.api.TestFactory
import java.io.File

/**
 * 서비스의 시험 소스에서 상속하면 모든 규칙이 그 서비스의 시험으로 실행된다.
 *
 * ```
 * class ArchitectureTest : ArchitectureContractTest("order")
 * ```
 *
 * @param directory 프로젝트 루트(settings.gradle.kts가 있는 곳)에서 본 서비스의 폴더
 */
abstract class ArchitectureContractTest(private val directory: String) {
    @TestFactory
    fun architecture(): List<DynamicTest> {
        val files = productionFiles(Konsist.scopeFromExternalDirectory(projectRoot().resolve(directory).path).files)
        return ArchitectureRules.all.map { rule ->
            DynamicTest.dynamicTest(rule.name) {
                // 검사할 파일을 찾지 못하면 모든 규칙이 통과하므로 먼저 확인한다.
                assertFalse(files.isEmpty()) { "$directory 에서 검사할 Kotlin 파일을 찾지 못했습니다." }
                val violations = rule.violations(files)
                assertTrue(violations.isEmpty()) { violations.joinToString("\n") }
            }
        }
    }

    /** Konsist는 저장소(.git)가 없으면 루트를 찾지 못하므로 Gradle 설정 파일로 찾는다. */
    private fun projectRoot(): File = generateSequence(File("").absoluteFile) { it.parentFile }
        .firstOrNull { it.resolve("settings.gradle.kts").exists() || it.resolve("settings.gradle").exists() }
        ?: error("settings.gradle(.kts)가 있는 프로젝트 루트를 찾지 못했습니다.")

    companion object {
        /** 시험 코드, ojak이 만든 코드(generated), jOOQ가 만든 코드(build)는 검사하지 않는다. */
        fun productionFiles(files: List<KoFileDeclaration>): List<KoFileDeclaration> = files.filter { file ->
            val path = file.path.replace('\\', '/')
            "/src/main/" in path && "/generated/" !in path && "/build/" !in path
        }
    }
}
