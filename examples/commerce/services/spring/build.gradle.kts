plugins {
    java
    kotlin("jvm") version "2.4.21" apply false
    kotlin("plugin.spring") version "2.4.21" apply false
    id("org.jetbrains.kotlinx.kover") version "0.9.11"
    id("org.springframework.boot") version "4.2.1" apply false
    id("com.google.protobuf") version "0.9.5" apply false
    id("org.jooq.jooq-codegen-gradle") version "3.21.10" apply false
}

subprojects {
    apply(plugin = "java")
    // Kover가 모듈을 구별하도록 서비스마다 group을 다르게 둔다.
    group = if (parent == rootProject) "commerce" else "commerce.${parent!!.name}"
    version = "1.0.0"
    java { toolchain { languageVersion.set(JavaLanguageVersion.of(21)) } }
    repositories { mavenCentral() }
    tasks.withType<JavaCompile> { options.encoding = "UTF-8"; options.compilerArgs.add("-parameters") }
    tasks.withType<Test> { useJUnitPlatform() }

    dependencies {
        "testImplementation"(platform("org.junit:junit-bom:6.1.3"))
        "testImplementation"("org.junit.jupiter:junit-jupiter")
        "testRuntimeOnly"("org.junit.platform:junit-platform-launcher")
    }
    // domain에는 의존성을 추가하지 않는다. 그래서 Spring이나 생성 코드를 쓰면 컴파일되지 않는다.
    // gateway는 ojak의 공통 패키지라 Java 그대로 둔다. 그 밖의 모듈은 Kotlin이다.
    if (name != "gateway") {
        apply(plugin = "org.jetbrains.kotlin.jvm")
        apply(plugin = "org.jetbrains.kotlin.plugin.spring")
        configure<org.jetbrains.kotlin.gradle.dsl.KotlinJvmProjectExtension> {
            compilerOptions { freeCompilerArgs.addAll("-Xjsr305=strict", "-Xannotation-default-target=param-property") }
        }
    }
    apply(plugin = "org.jetbrains.kotlinx.kover")
    if (name != "domain" && name != "architecture-contract") {
        dependencies {
            "implementation"(platform("org.springframework.boot:spring-boot-dependencies:4.2.1"))
            // Spring Boot 4.2.1이 정한 버전에 알려진 취약점이 있어, 주 버전이 같은 수정 버전으로 올린다. Spring Boot를 올리면 지운다.
            "implementation"(platform("com.fasterxml.jackson:jackson-bom:2.21.10"))
            constraints {
                for (fixed in listOf("org.xerial.snappy:snappy-java:1.1.10.13", "at.yawk.lz4:lz4-java:1.11.4")) "implementation"(fixed)
            }
            "implementation"("org.jetbrains.kotlin:kotlin-reflect")
            "implementation"("com.fasterxml.jackson.module:jackson-module-kotlin")
            "implementation"("tools.jackson.module:jackson-module-kotlin")
        }
    }
}

for (service in listOf("claim", "order", "payment", "settlement", "wms")) {
    // ojak이 만든 이벤트 타입과 전달 설정
    project(":$service:events") {
        apply(plugin = "java-library")
        apply(plugin = "com.google.protobuf")
        dependencies {
            "api"("com.google.protobuf:protobuf-java:4.33.2")
            "api"("com.fasterxml.jackson.core:jackson-databind")
            "api"("com.fasterxml.jackson.datatype:jackson-datatype-jsr310")
            "api"("jakarta.annotation:jakarta.annotation-api")
        }
        configure<com.google.protobuf.gradle.ProtobufExtension> { protoc { artifact = "com.google.protobuf:protoc:4.33.2" } }
    }
    project(":$service:infrastructure") {
        dependencies {
            "implementation"(project(":$service:domain"))
            "implementation"(project(":$service:events"))
            "implementation"(project(":gateway"))
            "implementation"(project(":support"))
            "implementation"("org.springframework.boot:spring-boot-starter-webmvc")
            "implementation"("org.springframework.boot:spring-boot-starter-restclient")
        }
    }
    project(":$service:api") {
        apply(plugin = "org.springframework.boot")
        dependencies {
            "implementation"(project(":$service:domain"))
            "implementation"(project(":$service:events"))
            "implementation"(project(":gateway"))
            "implementation"(project(":support"))
            "implementation"("org.springframework.boot:spring-boot-starter-webmvc")
            "implementation"("org.springframework.boot:spring-boot-starter-restclient")
            "implementation"("org.springframework.boot:spring-boot-starter-validation")
            "implementation"("org.springframework.boot:spring-boot-starter-actuator")
            "implementation"("org.springframework.boot:spring-boot-starter-kafka")
            "implementation"("org.springframework.boot:spring-boot-starter-opentelemetry")
            "implementation"("org.springframework.kafka:spring-kafka")
            "runtimeOnly"("org.postgresql:postgresql")
            // 어댑터는 실행할 때만 연결된다. api 코드에서 직접 참조할 수 없다.
            "runtimeOnly"(project(":$service:infrastructure"))
        }
        tasks.named<org.springframework.boot.gradle.tasks.bundling.BootJar>("bootJar") { archiveFileName.set("$service.jar") }
    }
}

// 구조 규칙은 서비스마다 api의 시험에서 실행한다. 다른 모듈의 소스만 바뀌어도 다시 실행한다.
val contractModules = listOf("support" to "support") + listOf("claim", "order", "payment", "settlement", "wms").map { "$it:api" to it }
for ((path, directory) in contractModules) {
    project(":$path") {
        dependencies { "testImplementation"(project(":architecture-contract")) }
        tasks.withType<Test> {
            val modules = if (directory == "support") listOf("") else listOf("domain/", "infrastructure/", "api/")
            inputs.files(modules.map { rootProject.fileTree("$directory/${it}src/main") }).withPropertyName("architectureSources")
        }
    }
}

// DB 코드는 jOOQ로 쓴다. 테이블 코드는 DB 없이 schema.sql에서 만들고 저장소에 넣지 않는다.
val jooqModules = listOf("support", "claim:infrastructure", "order:infrastructure", "payment:infrastructure", "settlement:infrastructure", "wms:infrastructure")
for (path in jooqModules) {
    project(":$path") {
        apply(plugin = "org.jooq.jooq-codegen-gradle")
        val resources = projectDir.resolve("src/main/resources")
        val schema = resources.resolve(if (name == "support") "support-schema.sql" else "schema.sql")
        val owner = if (name == "support") "commerce.support" else "commerce.${parent!!.name}.infrastructure"
        val output = layout.buildDirectory.dir("generated-sources/jooq")
        // 코드를 만들 때만 고쳐 읽는다. 색인은 필요 없고, text는 jOOQ가 schema를 흉내 내는 DB에서 기본 키가 될 수 없다.
        val tables = layout.buildDirectory.file("jooq/tables.sql").get().asFile
        val prepare = tasks.register("jooqSchema") {
            inputs.file(schema)
            outputs.file(tables)
            doLast { tables.writeText(schema.readLines().filterNot { it.startsWith("CREATE INDEX") }.joinToString("\n").replace(Regex("\\btext\\b"), "varchar")) }
        }
        dependencies {
            "implementation"("org.springframework.boot:spring-boot-starter-jooq")
            "jooqCodegen"("org.jooq:jooq-meta-extensions:3.21.10")
        }
        configure<org.jooq.codegen.gradle.CodegenPluginExtension> {
            configuration {
                generator {
                    name = "org.jooq.codegen.KotlinGenerator"
                    database {
                        name = "org.jooq.meta.extensions.ddl.DDLDatabase"
                        properties {
                            property { key = "scripts"; value = tables.absolutePath }
                            property { key = "defaultNameCase"; value = "lower" }
                        }
                        // 코드를 만드는 DB에는 jsonb가 없어 JSON으로 읽힌다. 실제 열의 타입으로 되돌린다.
                        forcedTypes {
                            forcedType {
                                name = "JSONB"
                                includeExpression = ".*\\.(doc|lines)"
                            }
                        }
                    }
                    target {
                        packageName = "$owner.jooq"
                        directory = output.get().asFile.absolutePath
                    }
                }
            }
        }
        configure<org.jetbrains.kotlin.gradle.dsl.KotlinJvmProjectExtension> {
            sourceSets.getByName("main").kotlin.srcDir(output)
        }
        tasks.named("compileKotlin") { dependsOn("jooqCodegen") }
        tasks.named("jooqCodegen") {
            dependsOn(prepare)
            inputs.file(schema)
        }
    }
}

// 시험이 실행한 줄의 비율. `gradle koverHtmlReport`로 만든다. 생성 코드는 세지 않는다.
dependencies {
    for (module in subprojects.filter { it.buildFile.exists() && it.name != "gateway" && it.name != "architecture-contract" }) kover(project(module.path))
}
kover {
    reports { filters { excludes { packages("*.generated", "*.generated.*", "*.jooq", "*.jooq.*", "commerce.*.v1") } } }
}
