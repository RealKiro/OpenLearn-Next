// Android 客户端工程（OpenLearn Next 平板 / 大屏壳）。
//
// 刻意不引入 AndroidX / Kotlin / Compose：App 只做「原生壳 + 系统 WebView」，
// 依赖越少，CI 里需要下载的构件越少，构建也就越不容易因为某个三方库改版本而红。
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "OpenLearnNext"
include(":app")
