// AGP 8.7.x 要求 Gradle >= 8.9，且 compileSdk 35 需要 AGP >= 8.6。
// 两者由 .github/workflows/release-packages.yml 的 android 作业一起钉住。
plugins {
    id("com.android.application") version "8.7.3" apply false
}
