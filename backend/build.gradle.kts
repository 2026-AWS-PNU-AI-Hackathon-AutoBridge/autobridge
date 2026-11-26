plugins {
    java
    jacoco
    alias(libs.plugins.spring.boot)
    alias(libs.plugins.spotless)
}

group = "io.autobridge"
version = "0.1.0"

java {
    toolchain.languageVersion = JavaLanguageVersion.of(21)
}

repositories { mavenCentral() }

configurations.all {
    // 동기 클라이언트(Apache)만 쓴다 — 비동기용 Netty는 jar만 키운다
    exclude(group = "software.amazon.awssdk", module = "netty-nio-client")
}

dependencies {
    implementation(platform("org.springframework.boot:spring-boot-dependencies:${libs.versions.spring.boot.get()}"))
    implementation(platform(libs.aws.bom))
    implementation(libs.spring.boot.webmvc)
    implementation(libs.spring.boot.validation)
    implementation(libs.spring.boot.actuator)
    implementation(libs.spring.boot.security)
    implementation(libs.spring.boot.oauth2.client)
    implementation(libs.aws.dynamodb)
    implementation(libs.aws.s3)
    implementation(libs.aws.sfn)
    implementation(libs.aws.iot)
    implementation(libs.aws.iotdataplane)
    implementation(libs.aws.apache.client)
    implementation(libs.openhtmltopdf)
    testImplementation(libs.spring.boot.test)
    testImplementation(libs.json.schema.validator)
    testImplementation(libs.testcontainers)
    testImplementation(libs.archunit)
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

// 계약 원본 — 계약 시험 · 통합 시험이 직접 읽는다
val contractsDir = providers.gradleProperty("contractsDir")
    .map { file(it) }
    .orElse(file("../docs/contracts"))

spotless {
    java {
        target("src/**/*.java")
        googleJavaFormat()
    }
    format("misc") {
        target("*.gradle.kts", "gradle/*.toml", "src/main/resources/*.yml", "src/test/resources/*.txt")
        trimTrailingWhitespace()
        endWithNewline()
    }
}

tasks.withType<JavaCompile>().configureEach {
    // 경고 0 유지 (scripts/check.sh backend가 확인) — 새 경고는 빌드 실패
    options.compilerArgs.addAll(listOf("-Xlint:all,-processing,-serial", "-Werror"))
}

tasks.withType<Test>().configureEach {
    useJUnitPlatform()
    systemProperty("contractsDir", contractsDir.get().absolutePath)
}

tasks.test {
    useJUnitPlatform { excludeTags("integration", "contract") }
}

tasks.register<Test>("integrationTest") {
    description = "Runs tests tagged integration."
    group = "verification"
    testClassesDirs = sourceSets.test.get().output.classesDirs
    classpath = sourceSets.test.get().runtimeClasspath
    useJUnitPlatform { includeTags("integration") }
    shouldRunAfter(tasks.test)
}

tasks.register<Test>("contractTest") {
    description = "Runs tests tagged contract."
    group = "verification"
    testClassesDirs = sourceSets.test.get().output.classesDirs
    classpath = sourceSets.test.get().runtimeClasspath
    useJUnitPlatform { includeTags("contract") }
    shouldRunAfter(tasks.test)
}

tasks.jacocoTestReport { reports.xml.required.set(true) }
tasks.named<org.springframework.boot.gradle.tasks.bundling.BootJar>("bootJar") {
    archiveFileName.set("app.jar")
}
