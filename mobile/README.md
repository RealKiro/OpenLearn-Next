# 移动端（Android / HarmonyOS）

面向公开课、展示课场景的平板与大屏客户端。

## 先说结论：UI 一定跑在系统 WebView / ArkWeb 里

平台的前端是 React 19 + Vite + Konva 白板 + PPTX 渲染 + Recharts，服务端是
Express + better-sqlite3 + Socket.IO 的**常驻进程**。要做到「完全不依赖 Web 技术」
只有两条路，都不可行：

| 路线                                                                             | 可行性   | 代价                                                                                                        |
| -------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------- |
| APK 内嵌 Node 运行时（nodejs-mobile + better-sqlite3 交叉编译到 Android Bionic） | 勉强可行 | 上游基本停更；Node 每次升级都要重编原生模块；后台进程会被系统回收；**鸿蒙 NEXT 没有 Node 运行时，直接不通** |
| ArkTS + Compose 重写全部 UI                                                      | 可行     | 数月级重写，之后每条功能写三遍（Web / Android / HarmonyOS），三端必然漂移                                   |

所以这里交付的是**原生壳**：安装、全屏、常亮、防误退、文件上传下载这些「App 该有的
能力」由原生代码提供，**页面始终只有一份**（就是 Web 端那套）。

**能做到的是**：不依赖浏览器、不依赖公网、断网可用、可安装可全屏、可投屏。
**做不到的是**：脱离 WebView 的纯原生渲染。

## 推荐拓扑：服务端在教室，平板只做客户端

```
        ┌──────────────────────────────────────────────┐
        │ 教室主机（Windows / Linux / 信创小主机）       │
        │ 运行包或 Docker，内置 Node + SQLite           │
        └───────────────┬──────────────────────────────┘
                        │ 教室局域网（无需外网）
        ┌───────────────┼────────────────┬─────────────────┐
        │               │                │                 │
  教师平板 APK      教室大屏 / 一体机      学生设备
  （全屏、常亮）     （同一 APK）         （浏览器扫码，免安装）
```

为什么这样最稳：公开课最大的风险不是「App 够不够原生」，而是学校网络抖动、
公网不通、平台访问不了。服务端在教室里，这条链路就整体消失了。

校园网统一部署同样支持：把壳里的地址填成学校域名即可，两者是同一份代码。

## 目录

```
mobile/
├── android/                  # Android 壳（Java + 系统 WebView，无 AndroidX/Kotlin）
│   ├── app/src/main/java/com/openlearn/next/MainActivity.java
│   └── app/src/main/res/     # 布局、主题、自适应图标
└── harmony/                  # HarmonyOS NEXT 壳（ArkTS + ArkWeb）
    └── entry/src/main/ets/   # EntryAbility + Index 页（Web + 设置面板）
```

配套 CI 脚本：

| 脚本                                     | 作用                                                          |
| ---------------------------------------- | ------------------------------------------------------------- |
| `scripts/ci/gen-app-icon.mjs`            | 生成鸿蒙所需的 PNG 图标（纯 Node 光栅化，不依赖 ImageMagick） |
| `scripts/ci/inject-mobile-config.mjs`    | 注入版本号与默认服务器地址                                    |
| `scripts/ci/prepare-harmony-signing.mjs` | 从 Secrets 落盘签名材料并写入 `build-profile.json5`           |

## 服务器地址怎么定

三种方式，按场景选：

1. **首启填写（默认）**：包内地址为空时，第一次打开进「连接教室服务器」页。
   输入 `192.168.1.10:3000` 会自动补成 `http://`（内网 IP / localhost / `.local`
   判为内网走 http，其余走 https）。
2. **构建期预置**：仓库 Variables 设 `MOBILE_SERVER_URL=https://openlearn.school.edu.cn`，
   之后的包默认打开该地址，使用者不用填。
3. **运行期切换**：Android 长按桌面图标 →「切换服务器」；鸿蒙回到设置页改地址。
   换教室、换学校都不用重装。

地址保存在应用私有存储（Android `SharedPreferences` / 鸿蒙 `preferences`），
不会随卸载备份带走。

## Android

**环境**：JDK 17、Android SDK Platform 35、Gradle 8.9（工程不含 wrapper jar）。

```bash
# 版本号与（可选）默认地址注入
node scripts/ci/inject-mobile-config.mjs --version=0.8.0 --server-url=

# 构建（debug 包可直接安装）
gradle -p mobile/android -PappVersion=0.8.0 assembleDebug
# 产物：mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

正式包签名需要 keystore，CI 通过 `ANDROID_KEYSTORE_BASE64` 等 Secrets 注入；
本地可自行 `-P` 之外设置环境变量 `ANDROID_KEYSTORE_PATH` / `ANDROID_KEYSTORE_PASSWORD`
/ `ANDROID_KEY_ALIAS` / `ANDROID_KEY_PASSWORD`。

壳里已经处理的事：全屏沉浸 + 保持常亮、返回键优先回退 WebView 历史、文件上传
（`<input type=file>`）、下载走系统 DownloadManager（带 Cookie）、`target=_blank`
外链跳系统浏览器、主框架加载失败静默重试 3 次。

## HarmonyOS

**环境**：DevEco Studio 5.0+（API 12 / `5.0.0(12)`）或 DevEco 命令行工具 `hvigorw`。

```bash
cd mobile/harmony
hvigorw --mode module -p product=default -p buildMode=release assembleHap
# 产物：entry/build/default/outputs/default/*.hap
```

**签名是硬门槛**：`.hap` 必须用 AppGallery Connect 签发的证书签名才能安装，
`prepare-harmony-signing.mjs` 会从这些 Secrets 落盘并写进 `build-profile.json5`：

| Secret                                       | 内容                               |
| -------------------------------------------- | ---------------------------------- |
| `HARMONY_KEYSTORE_BASE64`                    | `.p12` 密钥库                      |
| `HARMONY_CERT_BASE64`                        | `.cer` 证书                        |
| `HARMONY_PROFILE_BASE64`                     | `.p7b` profile                     |
| `HARMONY_KEYSTORE_PASSWORD`                  | 密钥库口令                         |
| `HARMONY_KEY_ALIAS` / `HARMONY_KEY_PASSWORD` | 别名（默认 `openlearn`）/ 密钥口令 |

缺任意一项时脚本**跳过而不是失败**，但产物是 unsigned，只能本地验证、无法安装。

## 本地自检（不需要 SDK）

没有 JDK / Android SDK / DevEco 也能先确认工程「引用是自洽的」：

```bash
node scripts/ci/check-mobile.mjs
```

它核对：Java 里的 `R.xxx.yyy` 与 XML 的 `@type/name` 是否都有定义、Manifest
组件与桌面快捷方式的目标类是否存在、鸿蒙 `main_pages` / `abilities.srcEntry` /
`$media|$string|$color|$profile` 是否落地、图标是不是合法 PNG、`Index.ets` 的
地址注入标记有没有被改掉、两端版本号是否与 `package.json` 同频。

`ci.yml` 的 `mobile-shell` 作业与发布门禁都跑这一步，报错精确到 `file:line`；
真正的编译验证仍只能在装了 SDK 的机器上做。

## CI 里怎么跑

两个作业都在 `.github/workflows/release-packages.yml`：

- `android`：托管 runner 上跑（`ubuntu-24.04`，自带 Android SDK），产出
  `openlearn-next-<版本>-android-{universal.apk,universal.aab,debug.apk}`；
- `harmony`：**只在自建 runner 上跑**，需注册带 `self-hosted` / `linux` / `harmonyos`
  标签的机器（预装 DevEco 命令行工具），并在仓库 Variables 设
  `ENABLE_HARMONY_RUNNER=true`。未启用时该作业跳过，不影响桌面端发版。

产物统一进 GitHub Release，再由 Gitee Go 的发布流水线镜像到 Gitee Release。

| 类型     | 名称                                                                                                   | 用途                             |
| -------- | ------------------------------------------------------------------------------------------------------ | -------------------------------- |
| Variable | `MOBILE_SERVER_URL`                                                                                    | 包内预置的默认服务器地址（可空） |
| Variable | `ENABLE_HARMONY_RUNNER`                                                                                | `true` 才构建鸿蒙包              |
| Secret   | `ANDROID_KEYSTORE_BASE64` / `ANDROID_KEYSTORE_PASSWORD` / `ANDROID_KEY_ALIAS` / `ANDROID_KEY_PASSWORD` | Android 正式包签名               |
| Secret   | 见上表                                                                                                 | 鸿蒙签名                         |

## 公开课使用建议

1. **教师端装 APK**，学生端扫码用浏览器 —— 学生设备型号杂，免安装最省事；
2. 教室主机设开机自启（Linux 用 systemd，Windows 用计划任务），提前 10 分钟开机；
3. 平板与主机连同一个 Wi-Fi/AP，**不要走访客网络**（很多学校访客网络隔离终端）；
4. 投屏用平板 Type-C 转 HDMI 或教室无线投屏，App 读的是系统屏幕方向，横屏时布局会自动切换；
5. 白板手写笔压感走 WebView 的 Pointer Events，系统浏览器/WebView 版本越新越稳。

## 已知边界

- **不内置 Node**：客户端必须连到一个运行中的服务端，不存在「只有平板也能用」的模式；
- **鸿蒙只覆盖 NEXT**（API 12+）；HarmonyOS 4.x 及更早（兼容安卓）直接装 APK；
- 未配签名密钥时 Android release APK 为 unsigned（debug 包可装，仅供内部验证）；
- 首屏需要连上教室主机，壳不做离线首屏缓存（课件本身由服务端返回）；
- `usesCleartextTraffic` 刻意打开（教室本地多为 `http://192.168.x.x`），公网部署请上 https；
- 鸿蒙工程未在仓库 CI 中做编译验证，首次在自建 runner 上跑可能需要按 SDK 版本微调
  `compatibleSdkVersion`。
