import groovy.json.JsonSlurper

plugins {
    kotlin("jvm") version "1.9.25"
    id("org.jetbrains.intellij.platform") version "2.2.1"
}

// One version for the browser extension and the plugin.
val manifest = JsonSlurper().parse(file("../outputs/review-inbox/manifest.json")) as Map<*, *>
version = manifest["version"] as String

repositories {
    mavenCentral()
    intellijPlatform { defaultRepositories() }
}

dependencies {
    intellijPlatform { intellijIdeaCommunity("2024.1.7") }
    testImplementation(kotlin("test"))
}

kotlin { jvmToolchain(17) }

intellijPlatform {
    buildSearchableOptions = false
    pluginConfiguration {
        ideaVersion {
            sinceBuild = "241"
            untilBuild = provider { null }
        }
    }
}

// The pages come from the same build as the browser extension. Run npm ci in tools/distribution first.
val buildPages by tasks.registering(Exec::class) {
    workingDir = file("../tools/distribution")
    commandLine("node", "build.mjs", "intellij")
    inputs.dir("../outputs/review-inbox")
    inputs.files("ide.js", "../tools/distribution/build.mjs", "../tools/distribution/icon.svg")
    outputs.dir(layout.buildDirectory.dir("pages"))
}
sourceSets.main { resources.srcDir(buildPages) }

tasks.test { useJUnitPlatform() }
