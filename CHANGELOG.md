# 更新日志 / Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 的结构，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [Unreleased]

暂无。

## [0.2.0] - 2027-01-01

### Added

- 识图页手动截取：相册、拍照或示例选图后先进入裁剪弹层，可拖动四角、边缘或框内移动选区，支持重置全图、整张识别、裁剪并识别，以及识别后再次截取；裁剪和 OCR 均在本机完成；
- 更醒目的安装入口：顶部新增琥珀色「安装 / 安装 App」按钮，文件页安装卡片始终提供可点击入口；
- 设备感知的安装指引：Android Chrome、iPhone / iPad Safari、桌面浏览器以及微信 / QQ 等内置浏览器分别给出步骤与提示，支持复制安装链接、浏览器原生一键安装与已安装状态提示；
- E2E 冒烟覆盖安装入口、Android / iPhone 指引、`beforeinstallprompt` 一键安装流程，以及手动截取弹层拖动、选区恢复、取消保留结果与离线裁剪识别；
- Android 离线 APK：原生 WebView 壳内置前端与 OCR 资源、系统相册/拍照文件选择、原生导出到「下载/ToolpathLens」，APK 作为 GitHub Release 附件分发（Android 10+）；
- `npm run android:assets`、`android/` 工程说明与构建文档；

### Fixed

- 修复部分手机浏览器中「从相册选择」「相册」无响应：将隐藏输入 + 脚本触发改为覆盖在按钮上的真实文件输入控件，直接由原生文件选择器接管点击；
- 修复 Android 导出程序时文件名被系统追加 `.txt`（`.nc.txt`）的问题，现在保留 `.nc` 扩展名。

后续工作请查看 [docs/ROADMAP.md](docs/ROADMAP.md)。

## [0.1.0] - 2027-01-01

首个公开版本，目标是把“编辑程序—识别程序—预演刀路”的核心流程带到手机上，并保持离线可用。

### Added

- 移动端优先的 PWA 外壳：可安装到主屏幕，应用壳、字体、图标和本地 OCR 资源由 Service Worker 预缓存；
- 程序编辑器：语法高亮、行号、示例程序、导入/导出与本地文件库；
- 本地 OCR：Tesseract.js（WASM）在浏览器内执行，支持拍照/相册输入、图像增强与识别结果校对；不调用云端 AI；
- 机床方言配置：发那科 Fanuc、马扎克 Mazak EIA/ISO、大隈 Okuma OSP（EIA/ISO 常用子集）、兄弟 Brother；
- G 代码解析与刀路预演：定位/直线/圆弧插补、单位与坐标模式、常见固定循环、子程序、工件坐标偏置、刀路分段回放、统计与诊断；
- 多视角刀路视图、图层开关、播放/暂停、倍率与拖动进度；
- 文档与项目治理：README、架构说明、路线图、贡献指南、Issue/PR 模板与 GitHub Pages 在线部署（CI/Pages Actions 工作流定义保存在 `ci-workflows` 分支，需具备 `workflow` 权限的账号启用）。

### Known limitations

- 不解析 Mazatrol 会话式单元，不支持车削/多通道/多轴联动、完整宏程序（变量、表达式、条件跳转）和全量 OEM 专用循环；
- G41/G42 刀具半径补偿、材料去除、真实碰撞/干涉与机床运动学不在本版本范围内；
- OCR 对倾斜、反光、低分辨率照片的准确率有限，必须人工校对；
- 首次加载需要联网下载 PWA 与 OCR 资源，之后可离线使用。

[Unreleased]: https://github.com/xxxhao/toolpath-lens/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/xxxhao/toolpath-lens/releases/tag/v0.2.0
[0.1.0]: https://github.com/xxxhao/toolpath-lens/releases/tag/v0.1.0
