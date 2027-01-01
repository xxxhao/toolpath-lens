# 更新日志 / Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 的结构，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [Unreleased]

暂无。

## [0.5.0] - 2027-01-01

### Added

- 选图后新增**放大确认预览**：拍照、相册或示例选图返回后先等比例显示完整照片，可双指捏合、鼠标滚轮、−/+ 按钮或“适应”缩放，并拖动查看细节；点“确认使用，下一步截取”后才进入手动截取，不满意可点“重新选择”，不会一点就跳过预览。
- E2E 覆盖：选图后先出现预览而不直接进入裁剪；放大按钮（100% → 135%）、滚轮缩放（→159%）、适应屏幕回到 100%、确认后才打开手动截取。

### Fixed

- 修复 PP-OCR 行合并缺陷：原实现用会被小标点/碎片拉低的 `minH` 计算纵向重叠，导致上下相邻 G 代码行被逐级串并成巨型行；改用以行内**中位高度**计算重叠，恢复逐行输出。
- 双栏版面检测不再被伸入栏缝的个别长注释误导：低覆盖阈值从最大覆盖的 5% 调整到 12%，仍要求两侧有足够文本量并保持栏内逐行聚类；本地实测用户提供的双栏屏幕照片由 **12 行 / 73%** 提升到 **40 行 / 90%**（PP-OCR，行序为左栏→右栏）。
- OCR 清洗增强（仅代码区，不动括号注释）：`Y` 被读成 `V`、`X` 被读成 `%`、行首 `G01/G02/G03` 被读成 `001/C03`，以及 `G02/G03` 中 X 值与下一坐标粘连时保守补回 `Y` 地址；过滤屏幕顶部 `EIA`/倍率栏，保留行内 `%` 的 G 代码行；修复 Android WebView 上 `069` 被读成 `G69` 缺失行以及 `G0Z…` 被读成 `G07…` 的跨平台差异。
- Android 版本更新到 0.5.0（versionCode 5）。

## [0.4.0] - 2027-01-01

### Added

- 刀路回放新增直观的**速度调节条**：0.25× / 0.5× / 1×（实时）/ 2× / 5× / 10× / 20× / 60× / 200×，支持 −/+ 按钮与滑块，默认 5×；播放中实时生效，便于慢速或快速观察加工过程；
- 本地 OCR 支持**多栏版面**：PP-OCR 文本框按纵向覆盖检测栏间空隙，先输出左栏全部行再输出右栏全部行，把双栏程序重新接成完整程序；检测到图像存在明显纵向栏缝时，即使 Tesseract 置信度尚可也会触发 PP-OCR 分栏复核；
- E2E 覆盖速度条按钮/滑块，以及合成双栏程序单（21 行按左栏→右栏正确排序）。

### Fixed

- 修复双栏机床屏幕/程序单中右栏不识别、或左右两栏同一水平行被拼进同一 G 代码行的问题（`mergePaddleItemsToLines` 现按栏分组、栏内按行合并）；

## [0.3.0] - 2027-01-01

### Added

- 识图页新增本地 **PP-OCR 增强引擎**（`ppu-paddle-ocr` + `onnxruntime-web` WASM-only）：Tesseract 置信度低于阈值或结果残缺时自动复核；深色机床屏幕/点阵字体使用 PP-OCRv5 English mobile，浅色程序单使用 PP-OCRv6 tiny；模型与运行时随 PWA/APK 离线打包；
- PP-OCR 文本框按视觉行重新合并，自动过滤标题栏、百分比与中文状态提示等界面噪声；结果卡显示本次使用的本地引擎；
- E2E 覆盖低置信度照片自动触发 PP-OCR 增强的在线与 Service Worker 离线流程；

### Fixed

- 修复自动纠偏：旧实现的网格采样会与点阵笔画周期混叠，且低对比度阴影图会被误判为大幅倾斜（曾把正常程序单误转 10°）；改为墨迹像素蓄水池均匀抽样 + 投影提升阈值；
- 增强点阵屏幕 G 代码清洗：修复 `G91` 被读成 `691`、`G43/G44` 后 Z 被读成 7/2、整圆缺少 X/Y 时 I 地址丢失，以及 `×→X`、`￥→Y` 等符号归一化；
- 修复增强复核启动后纠偏计数被覆盖的问题；
- Android 版本更新为 0.3.0（versionCode 3），内置 Tesseract + PP-OCR 双引擎离线资源。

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

[Unreleased]: https://github.com/xxxhao/toolpath-lens/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/xxxhao/toolpath-lens/releases/tag/v0.5.0
[0.4.0]: https://github.com/xxxhao/toolpath-lens/releases/tag/v0.4.0
[0.3.0]: https://github.com/xxxhao/toolpath-lens/releases/tag/v0.3.0
[0.2.0]: https://github.com/xxxhao/toolpath-lens/releases/tag/v0.2.0
[0.1.0]: https://github.com/xxxhao/toolpath-lens/releases/tag/v0.1.0
