plugins {
    application
    id("com.google.protobuf") version "0.9.5"
}
repositories { mavenCentral() }
sourceSets { main { proto { srcDir(System.getenv("PROTO_ROOT") ?: "../../../examples/commerce/specs/proto") } } }
dependencies {
    implementation("com.google.protobuf:protobuf-java:4.33.2")
    implementation("org.apache.kafka:kafka-clients:3.9.1")
    implementation("io.apicurio:apicurio-registry-protobuf-serde-kafka:3.4.0")
    runtimeOnly("org.slf4j:slf4j-nop:2.0.17")
}
protobuf { protoc { artifact = "com.google.protobuf:protoc:4.33.2" } }
java { toolchain { languageVersion.set(JavaLanguageVersion.of(21)) } }
tasks.withType<JavaCompile> { options.encoding = "UTF-8" }
application { mainClass.set("Interop") }
