// outbox, 중복 처리, 서비스 인증. 업무 코드는 두지 않는다.
plugins { `java-library` }
dependencies {
    "implementation"("org.springframework.boot:spring-boot-starter-webmvc")
    "implementation"("org.springframework.boot:spring-boot-starter-kafka")
    "implementation"("io.micrometer:micrometer-tracing")
}
