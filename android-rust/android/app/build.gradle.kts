import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
}

// Configurazione firma opzionale tramite keystore.properties (non committare segreti!)
val keystoreProps = Properties()
val keystorePropsFile = rootProject.file("keystore.properties")
if (keystorePropsFile.exists()) {
    FileInputStream(keystorePropsFile).use { keystoreProps.load(it) }
}

val rustAbiList = (project.findProperty("rustAbis") as String?)
    ?.split(",")
    ?.map { it.trim() }
    ?.filter { it.isNotEmpty() }
    ?: listOf("arm64-v8a", "armeabi-v7a", "x86_64")

val skipCargoBuild = (project.findProperty("skipCargoBuild") as String?)?.toBoolean() ?: false

android {
    namespace = "it.orarioscolastico.app"
    compileSdk = 35
    ndkVersion = (project.findProperty("ndkVersion") as String?) ?: "27.2.12479018"

    defaultConfig {
        applicationId = "it.orarioscolastico.app"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"

        ndk {
            abiFilters.addAll(rustAbiList)
        }
    }

    signingConfigs {
        if (keystorePropsFile.exists()) {
            create("release") {
                storeFile = rootProject.file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            signingConfig = if (keystorePropsFile.exists()) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
        }
        debug {
            applicationIdSuffix = ".debug"
            isDebuggable = true
        }
    }

    sourceSets {
        getByName("main") {
            jniLibs.srcDirs("src/main/jniLibs")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    packaging {
        jniLibs {
            useLegacyPackaging = false
        }
    }
}

val cargoBuildTask = tasks.register<Exec>("buildRustLibraries") {
    workingDir = file("../..")
    onlyIf { !skipCargoBuild }

    val argsList = mutableListOf("cargo", "ndk")
    for (abi in rustAbiList) {
        argsList.add("-t")
        argsList.add(abi)
    }
    argsList.addAll(
        listOf(
            "--platform", "24",
            "-o", "android/app/src/main/jniLibs",
            "build",
            "--manifest-path", "Cargo.toml",
            "--release",
            "--no-default-features",
            "--features", "android"
        )
    )
    commandLine(argsList)
}

tasks.named("preBuild") {
    if (!skipCargoBuild) {
        dependsOn(cargoBuildTask)
    }
}
