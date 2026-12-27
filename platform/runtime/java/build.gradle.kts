// 생성 코드와 함께 쓰는 공통 코드. 주소, 인증, 시간 제한, 재시도, 오류, Kafka 연결, 추적만 맡는다.
plugins {
    `java-library`
    `maven-publish`
}
dependencies {
    // 생성 코드와 이벤트를 받는 코드가 직접 쓰므로, 이 패키지를 쓰는 서비스도 컴파일할 때 볼 수 있어야 한다.
    "api"("org.springframework.boot:spring-boot-starter-web")
    "api"("org.springframework.kafka:spring-kafka")
    // 생성 코드는 Jackson 2를 쓴다. Spring Boot 4의 starter에는 Jackson 3만 들어 있다.
    "api"("com.fasterxml.jackson.core:jackson-databind")
    "api"("com.fasterxml.jackson.datatype:jackson-datatype-jsr310")
    "implementation"("io.micrometer:micrometer-tracing")
    "runtimeOnly"("io.micrometer:micrometer-tracing-bridge-otel")
    "runtimeOnly"("io.opentelemetry:opentelemetry-exporter-otlp")
}

// 이 폴더만 빌드할 때의 설정이다. 이름과 버전은 policy.yaml의 runtime.java와 같아야 한다.
if (project == rootProject) {
    group = "commerce"
    version = "1.0.0"
    findProperty("releaseVersion")?.let { require(it == version) { "The tag has version $it, but the version in build.gradle.kts is $version. Make them the same." } }
    java { toolchain { languageVersion.set(JavaLanguageVersion.of(21)) } }
    repositories { mavenCentral() }
    tasks.withType<JavaCompile> { options.encoding = "UTF-8"; options.compilerArgs.add("-parameters") }
    dependencies { "api"(platform("org.springframework.boot:spring-boot-dependencies:3.5.16")) }
    publishing {
        publications { create<MavenPublication>("gateway") { from(components["java"]) } }
        // 주소가 없으면 gradle publishToMavenLocal만 쓸 수 있다. GitLab CI에서는 작업 토큰으로 배포한다.
        System.getenv("MAVEN_PUBLISH_URL")?.let { address ->
            repositories {
                maven(address) {
                    name = "private"
                    System.getenv("CI_JOB_TOKEN")?.let { token ->
                        credentials(HttpHeaderCredentials::class) { name = "Job-Token"; value = token }
                        authentication { create<HttpHeaderAuthentication>("header") }
                    }
                }
            }
        }
    }
}
