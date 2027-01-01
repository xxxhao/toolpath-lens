# Android 离线壳（APK）

该目录是 **刀路速览** 的 Android 原生 WebView 壳。APK 内置前端页面、字体、图标、示例图片，以及 Tesseract OCR worker/WASM/英文模型（`eng.traineddata.gz.bin`）与 PP-OCRv5 English / PP-OCRv6 tiny 模型、ONNX Runtime WASM（`ocr/ppu/`），不需要外部浏览器，也不需要在首次启动时联网；OCR 与刀路计算仍全部在本机完成。

- 最低系统：Android 10（API 29）
- 应用 ID：`io.github.xxxhao.toolpathlens`
- 版本：0.5.0（versionCode 5）
- 权限：仅 `INTERNET`（WebView 加载本地 `appassets` 及打开外部链接所需，不用于上传数据）

## 已实现的 WebView 适配

- **内置资源映射**（`MainActivity.shouldInterceptRequest`）：把 `https://appassets.androidplatform.net/assets/...` 映射到 `assets/`，等效于 AndroidX WebViewAssetLoader，但无需 AndroidX 依赖；
- **OCR 语言模型 gzip 别名**：Android aapt 会自动解压文件名以 `.gz` 结尾的 asset 并去掉扩展名，所以构建资源脚本把语言模型改名为 `eng.traineddata.gz.bin`，拦截器对 `.gz` 的请求自动映射到 `.bin`，Tesseract 仍以 gzip 内容解压使用；
- **相册 / 拍照 / 文件选择**：`WebChromeClient.onShowFileChooser`。普通文件输入用系统文件选择器；带 `capture` 的输入用 `ACTION_IMAGE_CAPTURE` 与 MediaStore URI；`onActivityResult` 回调给 WebView；
- **原生导出桥**：`window.ToolpathNative.saveTextFile(name, content)` 把 `.nc` 导出到 `下载/ToolpathLens/`；网页端检测到原生桥时隐藏 PWA 安装入口；
- **PWA 关闭**：APK 构建使用 `VITE_BASE=./` 与 `VITE_DISABLE_PWA=1`；不使用 Service Worker，所有资源都在 APK 内。

## 本地构建

前置条件：Node.js >= 22、JDK 17、Android SDK Platform 34、Build-Tools 34.0.0、Gradle 8.7。设置好 `JAVA_HOME` / `ANDROID_HOME`（或在 `android/local.properties` 写入 `sdk.dir=...`）。

```powershell
npm ci
npm run android:assets   # 等价于 node scripts/prepare-android-assets.mjs
```

`npm run android:assets` 会以 `VITE_BASE=./`、`VITE_DISABLE_PWA=1` 构建 `dist/`，清空并拷贝到 `android/app/src/main/assets/public/`，再把 `ocr/lang/eng.traineddata.gz` 改名为 `.gz.bin`。Tesseract 与 PP-OCR 的模型/WASM 由 `npm run setup:ocr`（prebuild 自动调用）从 `node_modules` 和 `.cache/ocr-ppu/` 准备到 `public/ocr/`；新克隆首次运行会下载约 19 MB PP-OCR 模型到 `.cache/ocr-ppu/`。

签名文件不提交到仓库：在 `android/keystore/` 放置 `keystore.properties`（`storeFile` / `storePassword` / `keyAlias` / `keyPassword`）与 keystore。然后：

```powershell
cd android
gradle assembleRelease --no-daemon
```

输出：`android/app/build/outputs/apk/release/app-release.apk`。用 Android SDK 的 `apksigner verify --print-certs`、`aapt2 dump badging` 检查。

`android/settings.gradle` 默认使用阿里云 Google / Gradle Plugin / Maven Central 镜像，方便国内网络构建；如镜像不可用可改回 `google()`、`mavenCentral()`、`gradlePluginPortal()`。

## 验证状态

- **已验证**：Gradle release 构建成功；APK v2 签名验证通过；`aapt2 dump badging` 确认包名、版本 0.5.0（versionCode 5）、minSdk 29、targetSdk 34、应用名与启动 Activity；APK 内容包含全部前端与双 OCR 资源（`ocr/ppu/ort/ort-wasm-simd-threaded.wasm` 14,848,852 字节、PP-OCRv5 English / v6 tiny 模型与词典）；解包出的 `eng.traineddata.gz.bin` 为 2,952,873 字节且以 gzip 魔数 `1F 8B` 开头；
- **已验证（Android 14 模拟器）**：通过 ApkStart 0.5.0 的 Android 14（API 34）Google Play x86_64 模拟器实际安装运行。**0.5.0 验证**了启动与版本（0.5.0 / versionCode 5）、选图返回后先进入可放大确认预览（放大到 182% 再确认，确认前不进入裁剪）、确认后手动截取，以及用户提供的双栏机床屏幕照片在本地 PP-OCR 下识别并按“左栏→右栏”接续（41 行、90% 置信度、约 7.0 秒）；**0.4.0 已验证**默认 5× 回放速度条（连按两次 − 降到 1× · 实时）和双栏样图 21 行 / 91% / 约 1.7 秒；**0.3.0 已验证**内置 Tesseract、手动截取、真实马扎克屏幕照片自动触发 PP-OCR（11 行、88% / 约 3.1 秒）以及导出 `.nc` 到 `下载/ToolpathLens/`；
- **尚未验证**：原生相机拍照链路（模拟器未配置摄像头）。首次安装后请实际验证「拍照识别」；如遇问题请附机型、Android 版本与操作步骤到 GitHub Issues。

## 发布

APK 作为 GitHub Release 附件发布（当前为 `v0.5.0` 的 `toolpath-lens-v0.5.0-android.apk`），不提交到 Git 历史。Android 10+ 用户可允许“安装未知应用”后直接安装。
