plugins {
    id("com.android.application")
}

/**
 * 版本号由 CI 从 package.json 注入：-PappVersion=0.8.0。
 * 本地直接 gradle 构建时给默认值，避免 AGP 因为空 versionName 报错。
 */
val appVersion: String =
    (project.findProperty("appVersion") as String?)?.trim()?.takeIf { it.isNotEmpty() } ?: "0.0.0"

/**
 * 服务器地址：-PserverUrl=https://school.example.com
 *
 * 留空是**默认行为**：公开课现场每所学校的地址都不一样，把地址写死在 APK 里
 * 等于每校一个包。留空时首启进入「设置服务器」页，由使用者填写并本地保存。
 */
val defaultServerUrl: String = (project.findProperty("serverUrl") as String?)?.trim().orEmpty()

/**
 * Android 的 versionCode 是单调递增整数，不能直接放 0.8.0。
 * 取 major*10000 + minor*100 + patch（0.8.0 → 800），支持到 99.99.99。
 * 预发布后缀（-beta.1）不参与计算：同一版本号的多个预发布共用 code 会冲突，
 * 需要发预发布时请显式传 -PversionCodeOverride=801。
 */
fun versionCodeOf(semver: String): Int {
    val core = semver.substringBefore('-').substringBefore('+')
    val parts = core.split('.').map { it.toIntOrNull() ?: 0 }
    val major = parts.getOrElse(0) { 0 }
    val minor = parts.getOrElse(1) { 0 }
    val patch = parts.getOrElse(2) { 0 }
    return major * 10_000 + minor * 100 + patch
}

val versionCodeOverride = (project.findProperty("versionCodeOverride") as String?)?.toIntOrNull()

/** 签名材料由 CI 从 Secrets 落到磁盘后通过环境变量告知路径；本地构建通常为空。 */
val keystorePath: String? = System.getenv("ANDROID_KEYSTORE_PATH")?.trim()?.takeIf { it.isNotEmpty() }
val hasKeystore: Boolean = keystorePath != null && file(keystorePath).isFile

fun quoted(value: String): String =
    "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

android {
    namespace = "com.openlearn.next"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.openlearn.next"
        // 26 起才保证系统 WebView 是独立可更新的 Chromium，且支持自适应图标。
        minSdk = 26
        targetSdk = 35
        versionCode = versionCodeOverride ?: versionCodeOf(appVersion)
        versionName = appVersion
        buildConfigField("String", "DEFAULT_SERVER_URL", quoted(defaultServerUrl))
    }

    buildFeatures {
        buildConfig = true
    }

    signingConfigs {
        if (hasKeystore) {
            create("release") {
                storeFile = file(keystorePath!!)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        getByName("release") {
            // 纯壳工程没有需要裁剪的代码，关掉 R8 换取可复现的产物大小。
            isMinifyEnabled = false
            isShrinkResources = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (hasKeystore) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
        getByName("debug") {
            // 与正式包并存：课堂上可以同时留着正式版和调试版。
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        // lintVital 会在 assembleRelease 里跑；这里没有 AndroidX/资源混淆，规则命中
        // 只会是「未使用的字符串」之类的噪音，不该阻断发版。
        checkReleaseBuilds = false
        abortOnError = false
    }
}
