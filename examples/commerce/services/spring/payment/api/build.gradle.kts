// 나머지 의존성은 상위 build.gradle.kts에서 정한다.
dependencies {
    implementation("io.swagger.core.v3:swagger-annotations-jakarta:2.2.41")
    // 스펙은 시험에서 만든다. 운영 서버에는 스펙을 내보내는 주소가 없다.
    testImplementation("org.springdoc:springdoc-openapi-starter-webmvc-api:3.3.1")
    testImplementation("org.springframework.boot:spring-boot-starter-webmvc-test")
}

// 스펙을 다시 만들 때: gradle :payment:api:test -PwriteSpec
tasks.test {
    val specs = generateSequence(projectDir) { it.parentFile }.map { it.resolve("specs/openapi/payment.yaml") }.first { it.exists() }
    inputs.file(specs)
    systemProperty("spec.file", specs.path)
    systemProperty("spec.write", project.hasProperty("writeSpec"))
}
