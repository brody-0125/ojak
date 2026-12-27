package commerce.architecture

import com.lemonappdev.konsist.api.declaration.KoClassDeclaration
import com.lemonappdev.konsist.api.declaration.KoFileDeclaration

/** 규칙 하나. violations는 어긴 곳을 사람이 읽을 문장으로 돌려준다. */
class ArchitectureRule(val name: String, val violations: (List<KoFileDeclaration>) -> List<String>)

/**
 * 헥사고날 서비스의 구조 규칙. 파일의 위치는 package로 판단한다.
 *
 * - domain.model: 도메인 객체
 * - domain.port.inbound: in port. 이름은 {리소스}{동사}QueryIn 또는 CommandIn, 메서드는 하나
 * - domain.port.outbound: out port. 이름은 {리소스}{동사}Port
 * - domain.service: in port 구현체. 이름은 {리소스}{동사}InPortAdapter
 * - domain.support: 여러 in port 구현체가 함께 쓰는 로직
 * - infrastructure: out port 구현체. 이름은 {리소스}{동사}OutPortAdapter
 * - api: 바깥에서 들어오는 요청과 조립
 */
object ArchitectureRules {
    private val IN_PORT = Regex("([A-Z][a-z0-9]*){2,}(QueryIn|CommandIn)")
    private val OUT_PORT = Regex("([A-Z][a-z0-9]*){2,}Port")
    private val DOMAIN_AREAS = listOf("model", "port.inbound", "port.outbound", "service", "support")
    private val DOMAIN_IMPORTS = listOf("java.", "javax.", "kotlin.")
    private val BANNED_PERSISTENCE =
        listOf("org.springframework.jdbc.", "org.springframework.data.jpa.", "org.springframework.orm.jpa.", "jakarta.persistence.", "javax.persistence.", "org.hibernate.", "java.sql.")

    val all: List<ArchitectureRule> = listOf(
        ArchitectureRule("domain의 파일은 정해진 다섯 영역에 둔다") { files ->
            files.filter { it.area()?.startsWith("domain") == true }
                .filter { file -> DOMAIN_AREAS.none { file.area() == "domain.$it" || file.area()!!.startsWith("domain.$it.") } }
                .map { "${it.path}: domain.{${DOMAIN_AREAS.joinToString()}} 가운데 한 곳이 아닙니다." }
        },
        ArchitectureRule("domain은 domain과 표준 라이브러리만 참조한다") { files ->
            files.filter { it.area()?.startsWith("domain") == true }.flatMap { file ->
                val domain = file.packageName().substringBefore(".domain") + ".domain."
                file.imports.map { it.name }
                    .filter { name -> (DOMAIN_IMPORTS + domain).none(name::startsWith) }
                    .map { "${file.path}: $it 를 참조합니다." }
            }
        },
        ArchitectureRule("in port는 {리소스}{동사}QueryIn 또는 CommandIn 인터페이스이고 메서드가 하나다") { files ->
            files.filter { it.area() == "domain.port.inbound" }.flatMap { file ->
                val others = file.classes(includeNested = false).map { "${file.path}: ${it.name} 은 인터페이스가 아닙니다." }
                others + file.interfaces(includeNested = false).flatMap { port ->
                    listOfNotNull(
                        "${file.path}: ${port.name} 이름이 규칙과 다릅니다.".takeUnless { IN_PORT.matches(port.name) },
                        "${file.path}: ${port.name} 의 메서드가 하나가 아닙니다."
                            .takeUnless { port.functions(includeNested = false).size == 1 && port.properties(includeNested = false).isEmpty() },
                        "${file.path}: ${port.name} 은 다른 인터페이스를 상속할 수 없습니다.".takeUnless { port.parents().isEmpty() },
                    )
                }
            }
        },
        ArchitectureRule("out port는 {리소스}{동사}Port 인터페이스다") { files ->
            files.filter { it.area() == "domain.port.outbound" }.flatMap { file ->
                val others = file.classes(includeNested = false).map { "${file.path}: ${it.name} 은 인터페이스가 아닙니다." }
                others + file.interfaces(includeNested = false)
                    .filterNot { OUT_PORT.matches(it.name) }
                    .map { "${file.path}: ${it.name} 이름이 규칙과 다릅니다." }
            }
        },
        ArchitectureRule("domain.service의 클래스는 InPortAdapter다") { files ->
            files.filter { it.area() == "domain.service" }.flatMap { file ->
                file.classes(includeNested = false)
                    .filterNot { it.name.endsWith("InPortAdapter") && it.ports().any(::isInPort) }
                    .map { "${file.path}: ${it.name} 은 in port를 구현하는 InPortAdapter가 아닙니다." }
            }
        },
        ArchitectureRule("in port 구현체는 port 하나만 구현하고 이름을 port에서 딴다") { files ->
            files.implementations().filter { (_, type) -> type.ports().any(::isInPort) }.flatMap { (file, type) ->
                val port = type.ports().first(::isInPort)
                val expected = port.removeSuffix("QueryIn").removeSuffix("CommandIn") + "InPortAdapter"
                listOfNotNull(
                    "${file.path}: ${type.name} 은 port를 둘 이상 구현합니다.".takeUnless { type.ports().size == 1 },
                    "${file.path}: ${type.name} 의 이름은 $expected 이어야 합니다.".takeUnless { type.name == expected },
                    "${file.path}: ${type.name} 은 domain.service에 둡니다.".takeUnless { file.area() == "domain.service" },
                    "${file.path}: ${type.name} 의 공개 메서드가 하나가 아닙니다.".takeUnless {
                        type.functions(includeNested = false, includeLocal = false).count { it.hasPublicOrDefaultModifier } == 1
                    },
                )
            }
        },
        ArchitectureRule("out port 구현체는 port 하나만 구현하고 infrastructure의 OutPortAdapter다") { files ->
            files.implementations().filter { (_, type) -> type.ports().any(::isOutPort) }.flatMap { (file, type) ->
                val expected = type.ports().first(::isOutPort).removeSuffix("Port") + "OutPortAdapter"
                listOfNotNull(
                    "${file.path}: ${type.name} 은 port를 둘 이상 구현합니다.".takeUnless { type.ports().size == 1 },
                    "${file.path}: ${type.name} 의 이름은 $expected 이어야 합니다.".takeUnless { type.name == expected },
                    "${file.path}: ${type.name} 은 infrastructure에 둡니다.".takeUnless { file.area()?.startsWith("infrastructure") == true },
                )
            }
        },
        ArchitectureRule("in port 구현체에 @Transactional을 쓰지 않는다") { files ->
            files.implementations().filter { (_, type) -> type.name.endsWith("InPortAdapter") || type.ports().any(::isInPort) }
                .filter { (file, type) ->
                    val annotations = type.annotations + type.functions(includeNested = false, includeLocal = false).flatMap { it.annotations }
                    annotations.any { it.name.endsWith("Transactional") } || file.imports.any { it.name.endsWith(".Transactional") }
                }
                .map { (file, type) -> "${file.path}: ${type.name} 에 @Transactional이 있습니다. TransactionRunPort를 씁니다." }
        },
        ArchitectureRule("JDBC와 JPA를 쓰지 않는다") { files ->
            files.flatMap { file ->
                file.imports.map { it.name }
                    .filter { name -> BANNED_PERSISTENCE.any(name::startsWith) }
                    .map { "${file.path}: $it 를 참조합니다. jOOQ를 씁니다." }
            }
        },
        ArchitectureRule("api는 infrastructure를 참조하지 않는다") { files ->
            files.filter { it.area()?.startsWith("api") == true }.flatMap { file ->
                val infrastructure = file.packageName().substringBefore(".api") + ".infrastructure."
                file.imports.map { it.name }.filter { it.startsWith(infrastructure) }.map { "${file.path}: $it 를 참조합니다." }
            }
        },
    )

    private val AREA = Regex("\\.(domain|infrastructure|api)(\\.|$)")

    private fun KoFileDeclaration.packageName(): String = packagee?.name.orEmpty()

    /** commerce.order.domain.port.inbound -> domain.port.inbound */
    private fun KoFileDeclaration.area(): String? = AREA.find(packageName())?.let { packageName().substring(it.range.first + 1) }

    private fun List<KoFileDeclaration>.implementations(): List<Pair<KoFileDeclaration, KoClassDeclaration>> =
        flatMap { file -> file.classes().map { file to it } }

    private fun KoClassDeclaration.ports(): List<String> =
        parents().map { it.name.substringBefore('<').substringAfterLast('.') }.filter { isInPort(it) || isOutPort(it) }

    private fun isInPort(name: String): Boolean = name.endsWith("QueryIn") || name.endsWith("CommandIn")

    private fun isOutPort(name: String): Boolean = name.endsWith("Port")
}
