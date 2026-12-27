// Kotlin 서비스가 지켜야 하는 구조 규칙(Konsist). 다른 저장소에서도 쓸 수 있도록 Maven 저장소에 배포할 수 있게 둔다.
plugins {
    `java-library`
    `maven-publish`
}

dependencies {
    api("com.lemonappdev:konsist:0.18.1")
    api(platform("org.junit:junit-bom:6.1.3"))
    api("org.junit.jupiter:junit-jupiter")
}

java { withSourcesJar() }

publishing {
    publications {
        create<MavenPublication>("maven") { from(components["java"]) }
    }
}
