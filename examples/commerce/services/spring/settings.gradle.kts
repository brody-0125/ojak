rootProject.name = "commerce-spring"
include("support", "gateway", "architecture-contract")
project(":gateway").projectDir = file("../../platform/runtime/java")
for (service in listOf("claim", "order", "payment", "settlement", "wms")) {
    include("$service:domain", "$service:events", "$service:infrastructure", "$service:api")
}
