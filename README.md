<div align="center">
  <img src="public/icons/icon-192.png" width="112" height="112" alt="刀路速览图标：青绿 TL 刀路与琥珀色刀具节点" />
  <h1>刀路速览 · Toolpath Lens</h1>
  <p><strong>装进口袋的 CNC 程序编辑与刀路预演</strong><br />离线优先 · 本地 OCR · 无需云端 AI</p>
  <p>
    <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-2ee6c5.svg" />
    <img alt="PWA" src="https://img.shields.io/badge/PWA-installable-0b1117.svg" />
    <img alt="No cloud AI" src="https://img.shields.io/badge/OCR-local%20%2F%20no%20cloud%20AI-ffb547.svg" />
  </p>
</div>

> **独立开源项目声明**
> 刀路速览是一个独立开源项目，**不隶属于 CIMCO**，也不包含 CIMCO 的代码或商标素材。它借鉴桌面 CNC 编辑器“编辑 → 回放 → 校验”的工作流，并针对手机触控、车间现场和离线场景重新设计。CIMCO Edit 是其权利人的商标。

## 为什么做刀路速览

车间里经常只拿到一段程序、一张屏幕照片或同事发来的 `.nc` 文件，却要回到电脑前才能看刀路、查语法。刀路速览把这条路径缩短到一部手机：**拍下程序段或直接编辑 → 本机识别与校对 → 生成刀路并分段回放 → 保存到本地文件库**。识别和刀路计算都在浏览器内完成，不调用云端 AI，也不上传程序或照片。

## 功能一览（0.5.0）

| 模块 | 能力 |
| --- | --- |
| 离线 PWA | 可安装到主屏幕；应用壳、字体、图标和双本地 OCR 引擎（Tesseract + PP-OCR 模型与 ONNX Runtime WASM）由 Service Worker 预缓存，首次安装后断网也能使用；完整离线缓存约 50 MB |
| 安装入口 | 顶部琥珀色「安装」按钮 + 文件页安装卡片；按 Android、iPhone / iPad、桌面和微信 / QQ 内置浏览器给出逐步指引，支持时直接调起浏览器原生安装；浏览器安装无需 APK 或应用商店 |
| Android APK | 原生 WebView 离线壳，内置页面、字体、图标、示例图、Tesseract 与 PP-OCR 模型/WASM；支持系统相册/拍照选择、先放大确认再手动截取识别区域、文件导入与导出到 `下载/ToolpathLens`；从 GitHub Releases 直接下载安装（Android 10+） |
| 程序编辑器 | 面向触屏的代码编辑器：行号、G 代码语法高亮、示例程序、粘贴/文件导入、导出与本地文件库 |
| 本地 OCR | **Tesseract.js 7 + PP-OCR 双引擎均在本机运行**：先由 Tesseract 识别；置信度低（如在点阵机床屏幕上）时自动启用本地 PP-OCR 增强复核（深色屏幕用 PP-OCRv5 English 专用模型，浅色程序单用 PP-OCRv6 tiny），按行覆盖与清洗质量择优；PP-OCR 文本框按视觉行重新合并，并**自动检测左右分栏：先读左栏自上而下，再接右栏自上而下**（长注释少量伸入栏缝时也能识别）；过滤标题栏/状态栏。相册、拍照或示例选图后先进入**可放大确认预览**：双指捏合 / 滚轮放大、拖动查看细节，再点确认才进入手动截取，避免一点就选。相册、拍照或示例选图后可**手动框选/裁剪**（拖动四角、边缘或框内移动，整张识别与再次截取）；自动灰度、对比度拉伸、鲁棒纠偏、可选二值化/反相；清洗 `O/0`、`I/1`、`S/5` 等混淆并修复 `G91` 被读成 `691`、`G43` 后 Z 被读成 7/2 等点阵字体误读；还会保守修复代码区 `Y→V`、`X→%`、行首 `G→0/C` 及圆弧 X/Y 粘连（注释不动）；**结果先进入校对区，不会未经确认直接替换程序** |
| 机床方言 | 发那科 Fanuc、马扎克 Mazak（EIA/ISO）、大隈 Okuma OSP、兄弟 Brother 的常用铣削 G 代码子集；支持自动识别并显示判断依据 |
| 刀路模拟 | 解析定位/直线/圆弧插补、平面选择、公英制、绝对/增量、工件坐标系、常见钻孔/攻丝循环与同一文件内的 O 字子程序；输出逐段刀路与行程/时长统计 |
| 可视化与回放 | 3D 轨道视角与 XY / XZ / YZ 正交视图；快速移动、切削、圆弧和固定循环分层显示；播放/暂停、**0.25×–200× 回放速度条（−/+ 按钮与滑块，默认 5×）**、拖动时间轴、刀具位置与行号联动 |
| 校验与诊断 | 语法、缺少参数、无法计算的圆弧、未实现指令等按严重级别列出，可点击跳转到源代码行；诊断只针对已支持的语法子集 |
| 本地文件库 | 程序保存在当前浏览器的本地存储中；支持新建、重命名、删除、导入/导出；可随时导出备份 |

## 界面预览

<p align="center">
  <img src="docs/screenshots/desktop-workbench.png" alt="桌面工作台：G 代码编辑器与 3D 刀路预览并排" width="920" />
</p>
<p align="center">
  <img src="docs/screenshots/mobile-editor.png" alt="手机程序编辑器" width="200" />
  <img src="docs/screenshots/mobile-toolpath.png" alt="手机 3D 刀路回放" width="200" />
  <img src="docs/screenshots/mobile-crop.png" alt="识图页手动截取识别区域" width="200" />
  <img src="docs/screenshots/mobile-ocr.png" alt="本地 OCR 识别结果校对" width="200" />
  <img src="docs/screenshots/mobile-install.png" alt="手机安装指引：添加到主屏幕（也可从 Releases 下载 Android APK）" width="200" />
</p>
<p align="center"><sub>真实渲染截图：桌面工作台 · 程序编辑 · 刀路回放 · 手动截取 · 本地 OCR 校对 · 安装到主屏幕指引（使用内置示例）</sub></p>

> 示例说明：对内置程序单示例，Tesseract 本地 OCR 约 1 秒输出 21 行完整程序（本机实测置信度 77%，两条低置信度提示的文字实际正确）。对阴影、低对比度、小字或点阵机床屏幕照片，应用会自动改用本地 PP-OCR 增强引擎复核；真实手机拍摄受光照、反光、字体和抖动影响，仍必须按界面提示校对后再使用。重建该示例图可运行 `python scripts/make_sample_image.py`（需要 Pillow 和本机等宽粗体字体）。

## 快速开始

环境要求：**Node.js >= 22**（已在 Node 24 上验证）与 npm。

```bash
npm install
npm run dev
```

- 开发服务器默认监听局域网（`vite.config.ts` 中 `server.host: true`），终端会输出 `Local` 和 `Network` 地址；手机连接同一 Wi-Fi 后访问 `http://<电脑局域网IP>:5173` 即可预览界面。
- `predev` 会自动运行 `scripts/setup-ocr-assets.mjs`，把 Tesseract 的 worker/WASM 内核/英文模型复制到 `public/ocr/`，并准备 PP-OCR 模型与 ONNX Runtime WASM。首次运行会从 hf-mirror / GitHub 下载约 19 MB 的 PP-OCR 模型到 `.cache/ocr-ppu/`（之后复用缓存）。也可手动执行 `npm run setup:ocr`。`public/ocr/` 与 `.cache/` 是生成物，已被 `.gitignore` 忽略。
- **仅用局域网 HTTP 不能安装 PWA 或启用 Service Worker**：浏览器要求 HTTPS 或 `localhost`。要在手机上完整验证安装与离线，请使用已部署的 GitHub Pages HTTPS 地址，或为本地预览配置受信任的 HTTPS。

生产构建与本地预览：

```bash
npm run build
npm run preview
```

- `prebuild` 会先准备 OCR 资源；`build` 执行 `tsc --noEmit` 与 Vite 生产构建，结果在 `dist/`。
- 预览服务默认监听 `4173` 端口。电脑上用 `http://localhost:4173` 可验证 Service Worker；局域网手机 HTTP 访问仅用于预览页面。
- 要在子路径部署（如 GitHub Pages），设置 `VITE_BASE`，例如 PowerShell：`$env:VITE_BASE='/toolpath-lens/'; npm run build`。`vite.config.ts` 会规范化末尾斜杠；不设置时默认 `/`。

## 安装为手机应用与离线使用

> **两种安装方式**：Android 用户可以直接下载安装离线 APK（见下方《Android APK（离线安装包）》）；也可以继续把网页当作 **PWA（渐进式 Web 应用）** 使用。网页端的安装入口在页面顶部琥珀色的 **「安装」** 按钮（电脑上显示「安装 App」）；点开后按提示添加到主屏幕即可，不需要应用商店，装好后有独立图标、全屏界面和离线缓存。

1. 用手机 **Chrome** 或 **Safari** 打开 `https://xxxhao.github.io/toolpath-lens/`，保持联网完成首次加载。**不要在微信 / QQ 等内置浏览器中直接安装**；如果已经在那里打开，请点右上角「···」→「在浏览器打开」，或复制页面里的安装地址到系统浏览器。
2. 点页面顶部琥珀色的 **「安装」** 按钮（电脑上是「安装 App」）：如果浏览器已就绪，会看到 **「一键安装到主屏」**，按系统弹窗确认即可；否则弹层会按设备显示步骤。**Android**：浏览器右上角「⋮」→「安装应用」或「添加到主屏幕」；**iPhone / iPad**：Safari 底部「分享」→「添加到主屏幕」→「添加」。
3. 首次在线加载（安装 PWA 时）会预缓存页面资源以及两个本地 OCR 引擎的全部资源（Tesseract worker/WASM/英文模型 + PP-OCR 模型 + ONNX Runtime WASM，约 50 MB），之后断网也可完成普通识别和 PP-OCR 增强复核。请在联网状态完成一次加载/安装后再断网测试。
4. 之后可从主屏幕启动；长按或快捷方式“**拍照识程序**”会打开 `?tab=ocr`。
5. 应用采用 `autoUpdate` 更新策略；有新版本时会自动接管缓存，必要时重新加载页面。

> **离线边界**：没有安装到 PWA 或未完成首次资源加载时，离线不可用；清理站点数据或卸载 PWA 会同时清除离线缓存和本地文件库，请先导出重要程序。

项目已发布到 GitHub Pages，网页端可直接访问 `https://xxxhao.github.io/toolpath-lens/`；安装入口就是页面顶部「安装」按钮。GitHub Releases 同时提供 Android APK、源码与版本说明。本仓库当前由 `gh-pages` 分支提供网页静态构建；如后续在具备 `workflow` 权限的账号下补充 `.github/workflows` 的 Pages 工作流，请把仓库 **Settings → Pages** 的 Source 改为 **GitHub Actions**。

### Android APK（离线安装包）

不想走“浏览器添加到主屏幕”？可以直接下载安装 APK：

- **下载**：[toolpath-lens-v0.5.0-android.apk](https://github.com/xxxhao/toolpath-lens/releases/download/v0.5.0/toolpath-lens-v0.5.0-android.apk)（29,990,328 字节，约 28.6 MB，要求 **Android 10 / API 29 及以上**）
- **校验**：SHA-256 `A4607A8D9B639B5366C5D1C6F9A37C3A0E0C77EEB77D3CE28F4DE4210C3C89A9`；包名 `io.github.xxxhao.toolpathlens`，版本 0.5.0（versionCode 5），APK v2 签名。
- **安装**：把 APK 下载到手机 → 用文件管理器打开 → 如系统提示“未知来源 / 安装未知应用”，允许当前文件管理器或浏览器安装 → 确认安装。首次打开即可完全离线使用（页面、字体、Tesseract 与 PP-OCR 模型/ONNX Runtime WASM 都已打包）。
- **功能**：系统相册选择、拍照、选图后先放大确认再手动截取识别区域、Tesseract + PP-OCR 双本地 OCR 引擎、文件导入、程序库、刀路模拟与回放；点“导出”会保存 `.nc` 到 `下载/ToolpathLens/`。
- **源码与构建**：Android WebView 壳位于 `android/`，构建说明见 [android/README.md](android/README.md)。
- **验证说明**：APK 已完成构建、v2 签名、资源结构与包内容校验，并在 Android 14（API 34）Google Play x86_64 模拟器中通过 ApkStart 实际安装运行。**0.5.0 验证**了启动与版本（0.5.0 / versionCode 5）、选图返回后先进入可放大确认预览（放大到 182% 再确认，确认前不进入裁剪）、确认后手动截取，以及用户提供的双栏机床屏幕照片在本地 PP-OCR 下识别并按“左栏→右栏”接续（**41 行、90% 置信度、约 7.0 秒**）；**0.4.0 已验证**默认 5× 回放速度条（连按两次 − 降到 1× · 实时）和双栏样图 21 行 / 91% / 约 1.7 秒；**0.3.0 已验证**本地 OCR 示例、手动截取、**真实马扎克机床屏幕照片自动触发 PP-OCR 增强引擎（11 行、88% 置信度、约 3.1 秒）**以及原生导出 `.nc` 到 `下载/ToolpathLens/`。模拟器未配置摄像头，**拍照识别链路尚未实测**；如相册、拍照、截取或导出在你的机型上异常，请到 GitHub Issues 反馈机型和 Android 版本。


## 使用流程

1. **准备程序**：在“程序”页选择内置示例、粘贴程序，或从“文件”页导入 `.nc`、`.txt`、`.cnc`、`.mpf`、`.eia`、`.min`、`.tap`、`.gcode` 等文本文件。
2. **确认机床方言**：默认自动识别；也可以手动选择发那科 / 马扎克 EIA/ISO / 大隈 OSP / 兄弟机。可在设置中查看判断依据并填写 G54–G59 工件偏置（单位 mm）。
3. **模拟刀路**：进入“刀路”页查看三维/正交刀路、统计与诊断；用“回放速度”条上的 −/+ 按钮或滑块在 **0.25× 慢动作到 200× 快速预览**间调整（1× 为实时，默认 5×），拖动或播放回放，点击诊断条目跳回源代码行。
4. **拍照识别**：在“识图”页拍照或选图；照片从系统选择器返回后先进入**可放大确认预览**，用双指或滚轮放大、拖动查看细节，点“确认使用，下一步截取”（不满意可点“重新选择”）后才进入手动截取弹层。拖动四角、边缘或框内调整选区，只保留程序文字（也可点“识别整张图片”或“整张识别”），确认后在本机完成增强与 OCR。**如果画面是两栏程序显示，会自动先读左栏再读右栏并接成完整程序**。对照原图、置信度提示和校对提醒逐行检查可编辑的 G 代码，确认无误后再导入。导入后会自动新建程序并切到“刀路”页检查模拟结果；需要调整选区时点“重新截取”。
5. **保存与备份**：程序会存入本地文件库；需要迁移或在电脑上继续编辑时导出文件。

## 支持的机床与语法范围

> 下表描述 **0.5.0 的覆盖范围**（以 `MACHINE_PROFILES` 与回归测试为准）。刀路速览只实现常用的铣削 EIA/ISO 子集，不是任何控制器手册的完整替代。遇到未实现的 G/M 代码，模拟器会以诊断信息提示，而不是假装计算了它。

| 机床 / 控制器 | 典型识别线索 | 0.5.0 覆盖要点 |
| --- | --- | --- |
| **发那科 Fanuc** 0i / 31i 常用 ISO | `%`、`Oxxxx`、程序注释、`G54`、`M98 Pxxxx` | 常用铣削 ISO/EIA 子集：`G0–G3`、`G17–G19`、`G20/G21`、`G90/G91`；`G28/G30`、`G53`、`G54–G59`、`G54.1 Pn`（扩展坐标，默认偏置 0 并给出提示）、`G52` 局部坐标、`G50/G51` 缩放（近似，按程序原点）；`G73/G74/G76` 及 `G81–G89` 常用固定循环与 `G80/G98/G99`；同一文本内 O 字子程序（`M98/M198/M99`）；`G43/G49` 只记录，`G41/G42` 不做几何偏置 |
| **马扎克 Mazak** EIA/ISO | `MAZAK` / `SMOOTH` / `MAZATROL` 注释线索、与 Fanuc 接近的 ISO 代码 | 适用于 Smooth / Matrix 等系统的 **EIA/ISO 程序**（如后置输出的 G 代码）：`G54–G59` 工件坐标、`G43/G49`、`M98/M99`、`G73/G81–G89` 固定循环、`G50/G51` 缩放（近似）；`M198` 等外部子程序需先合并到同一文本再模拟；`MAZATROL` 会话式程序只产生警告，不解析 |
| **大隈 Okuma** OSP（EIA/ISO） | `$Oxxxx.MIN` 程序头、`G15 Hn`、`G56 Hn`、`CALL Oxxxx`、`RTS` | OSP EIA/ISO 常用子集：`G15 H01–H99` 选择工件坐标系（H01 对应 G54 类偏置）；`G56 Hn` 记录刀具长度补偿，**不改变刀路几何**；同一文本内 `CALL Oxxxx` / `RTS` 子程序；常用直线/圆弧插补、G17–G19、G90/G91 与共享模拟器支持的固定循环子集；Okuma 方言下 `G50/G51` 不按缩放处理，会提示并忽略 |
| **兄弟 Brother** B00 系列常用 ISO | `Oxxxx`、`M98 Pxxxx`、`M99`、常见 G 代码 | 常用 B00 铣削 ISO 子集：`G0–G3`、`G17–G19`、`G20/G21`、`G90/G91`；`G54–G59`、`G43/G49`、`G50/G51` 缩放（近似）；`G73/G74/G76` 及 `G81–G89` 固定循环与 `G98/G99`；同一文本内 O 字子程序与 `M98/M99`（外部子程序先合并） |

共通核心包括：毫米/英寸（统一按 mm 绘制，支持 G20/G21）、绝对/增量、G54–G59 偏置、XY/XZ/YZ 平面、顺/逆时针圆弧（R 或 I/J/K 半径/圆心方式，含整圆与螺旋插补）以及固定循环的基本钻/镗/攻丝运动。`G76` 精细镗与 `G87` 反镗按简化路径模拟（不建模主轴准停/让刀等细节），`G88` 等也采用简化退回并给出对应诊断；未识别的 G/M 代码会产生 warning 或 error，而不是生成猜测刀路。不同系统的非常用 G 代码编号、参数语义与 OEM 扩展以各自手册为准；欢迎按 [CONTRIBUTING.md](CONTRIBUTING.md) 提交带手册依据的方言案例。

### 0.1.0 明确不包含

- **Mazatrol 会话式程序**（单元、工艺参数、导航数据等）：不等同于 EIA/ISO G 代码，不承诺解析；
- **车削/车铣复合、多通道/多轴联动**、B/C 轴、刀尖半径补偿、螺纹切削循环；
- **完整宏程序**：变量、表达式、`#` 寄存器、`WHILE`/`IF`/`GOTO` 等只做识别提示或忽略，不执行逻辑；
- **G41/G42 刀具半径补偿的真实几何偏置**、刀具库、G43/G49 与 G56 长度补偿的真实尺寸链、动态工件偏置，以及旋转/镜像等未建模的坐标变换；`G50/G51` 只是按程序原点的近似缩放；
- **毛坯材料去除、过切/欠切、夹具刀具干涉、真实碰撞与机床运动学**；本工具不建立切屑体积模型，也不读取真实刀长/半径；
- **Okuma OSP 的全部专用 ATC/宏/系统变量**、Brother 的全量 OEM 固定循环及任何系统的全量专用指令集；
- **直接连接机床、DNC 下发、后处理生成、编辑 .eia/mazatrol 二进制文件或加密程序**；
- 把“无错误”当作上机许可。

## 安全声明（请先读）

> **刀路速览只用于程序编辑、OCR 辅助录入和视觉预演。**
>
> - 本应用**不连接机床**，不向任何控制器发送数据，也不控制轴运动；
> - 刀路、时长、行程、圆弧与诊断均为基于文本的近似计算；仿真起始位置、工件偏置、刀具半径与真实设备可能不同；
> - OCR 可能把 `0` 识成 `O`、`8` 识成 `B`、漏掉小数点或负号。**任何识别结果都必须人工逐行校对**；
> - 上机前必须以数控系统自带图形仿真、单段运行、进给/快速倍率开关、首件试切和机床厂家手册为准；
> - 如果你的工艺涉及深腔、薄壁、夹具近距或高风险材料，请使用经过验证的机床仿真/防碰撞方案，不要依赖本工具。

更多披露流程见 [SECURITY.md](SECURITY.md)。

## 隐私与离线数据

- **无云端 AI、无遥测、无账号、无广告**。识别调用本机 WebAssembly，程序段不会发送到任何 AI 服务；
- 运行时不需要 CDN：OCR worker、WASM 与语言模型在构建时由 `scripts/setup-ocr-assets.mjs` 放入 `public/ocr/`，随后被 Workbox 预缓存；
- 照片只在本机内存/Canvas 中处理，程序与文件名写入浏览器 `localStorage` 文件库，不会自动上传；
- 浏览器清理站点数据、切换浏览器或卸载 PWA 可能导致本地文件丢失，请导出备份；
- 向 Issue 提交样例前请脱敏，不要公开客户程序、图纸或照片中的身份信息。

## 技术栈

| 层面 | 选择 |
| --- | --- |
| 界面 | React 19、TypeScript、Lucide 图标、Manrope / JetBrains Mono 本地字体 |
| 编辑器 | CodeMirror 6 + 自定义 G 代码高亮 |
| 解析与模拟 | 纯 TypeScript 内核（`src/core/`），无网络与 DOM 依赖，可单独测试 |
| 刀路绘制 | Canvas 2D 自研投影与交互（`src/components/ToolpathViewer.tsx`） |
| 本地 OCR | Tesseract.js 7（WASM、LSTM-only，英文 `best_int` 量化模型）+ PP-OCR 增强引擎（ppu-paddle-ocr 6 + onnxruntime-web WASM-only，PP-OCRv5 English / PP-OCRv6 tiny 模型）；自研图像增强、文本行合并、G 代码语法清洗与质量择优调度 |
| PWA | vite-plugin-pwa 2（Workbox `generateSW`）、Web App Manifest、离线预缓存 |
| Android 壳 | 原生 WebView + `shouldInterceptRequest` 资源映射、`WebChromeClient` 相册/拍照、`ToolpathNative` 导出桥；Gradle 8.7 / AGP 8.6.1 / JDK 17 |
| 测试与交付 | Vitest、Playwright Core（本机 Chrome 验证与图标渲染）、GitHub Pages 在线演示（`gh-pages` 分支） |

更详细的数据流与扩展点见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 目录结构

```text
.
├─ src/
│  ├─ core/          # 机床方言、G 代码解析、刀路模拟、示例程序
│  ├─ ocr/           # 图像预处理、Tesseract.js / PP-OCR 双引擎调度、OCR 文本清洗
│  ├─ components/    # 代码编辑器、刀路视图/回放、文件库、设置等界面
│  ├─ lib/           # 本地存储、播放时间轴与格式化工具
│  └─ App.tsx        # 页面编排与工作流状态（具体入口随实现更新）
├─ android/         # Android 离线 WebView 壳源码与 Gradle 配置（APK 构建产物、assets 与签名不入库）
├─ public/
│  ├─ icons/         # favicon 与 PWA 图标（可复现生成）
│  └─ ocr/           # 生成物，不提交：Tesseract worker/core/lang、PP-OCR 模型与 ONNX Runtime WASM
├─ scripts/
│  ├─ setup-ocr-assets.mjs   # 准备 Tesseract 与 PP-OCR 模型/WASM（首次下载到 .cache/ocr-ppu）
│  ├─ generate-icons.mjs     # 生成品牌 SVG/PNG 图标
│  ├─ make_sample_image.py   # 重建 OCR 示例程序单
│  ├─ prepare-android-assets.mjs # 为 APK 准备内置 Web/OCR 资源（相对 base + 关闭 PWA）
│  └─ e2e-smoke.mjs          # 桌面/手机/OCR/离线 PWA/安装流程冒烟测试
├─ tests/           # 核心 79 项 + OCR 81 项（共 160 项）单元测试
├─ docs/            # 架构、路线图、README 截图（docs/screenshots）
├─ .github/         # Issue / PR 模板与仓库治理
└─ vite.config.ts   # Vite + PWA/Workbox 配置，支持 VITE_BASE
```

## 开发与测试

```bash
npm run typecheck     # tsc --noEmit
npm run test:run      # Vitest 单次运行
npm run build         # 类型检查 + Vite 生产构建（含 PWA 预缓存清单）
npm run android:assets # 构建并拷贝 APK 内置资源（详见 android/README.md，需要 JDK 17 + Android SDK 34 + Gradle 8.7）
npm run e2e           # 自动构建生产包，并用本机 Chrome/Edge 跑桌面、手机、OCR、离线 PWA 与安装指引冒烟
npm run icons         # 重新生成品牌图标（需要本机 Chrome/Edge，或设置 CHROME_PATH）
```

`npm run e2e` 需要本机 Chrome、Edge 或 Chromium；不在默认路径时设置 `CHROME_PATH`。脚本生成测试截图到 `test-results/e2e/`。当前自动化覆盖：桌面工作台与画布渲染、手机四页导航、设置与偏置、回放速度条从 0.25× 到 200× 调节与回放进度、诊断跳转、四种方言示例、导入/导出/删除/持久化、相册按钮调起原生文件选择器、**选图后先进入放大确认预览（按钮放大、滚轮缩放、适应屏幕，确认前不进入裁剪）**、手动截取弹层拖动/重新截取/取消保留结果、本地 OCR、低置信度照片自动触发 PP-OCR 增强（在线与 Service Worker 离线）、**双栏程序先左后右拼接**、Service Worker 离线重载与离线裁剪 OCR、安装入口/Android 与 iPhone 指引以及 `beforeinstallprompt` 一键安装。

贡献前请至少保证 `test:run` 与 `build` 通过。

## 路线图与项目管理

- 版本规划见 [docs/ROADMAP.md](docs/ROADMAP.md)（Now / Next / Later）；
- 缺陷与功能请求通过 GitHub Issues 模板提交；PR 请遵循 [CONTRIBUTING.md](CONTRIBUTING.md) 的分支、Conventional Commits 与检查清单；
- `main` 为稳定主分支，在线演示由 `gh-pages` 分支发布；建议维护者启用分支保护。CI/Pages 的 GitHub Actions 工作流定义已保存在本地 `ci-workflows` 分支，账号具备 `workflow` 权限后可合入 `.github/workflows/` 启用；
- 发布版本使用 SemVer 标签（如 `v0.1.0`）并更新 [CHANGELOG.md](CHANGELOG.md)。

## 参与贡献

欢迎车间工程师、CNC 编程员、前端与 OCR 爱好者一起完善：

- 报告问题或给出脱敏的机床方言案例（附控制器手册依据更好）；
- 贡献真实拍摄场景下可公开的 OCR 样本与失败复现；
- 改进移动端交互、可访问性与离线体验；
- 从 [docs/ROADMAP.md](docs/ROADMAP.md) 的 Now / Next 中挑选 Issue，先评论认领再开 PR。

请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。安全问题请不要公开提交，按 [SECURITY.md](SECURITY.md) 私下报告。

## 开源协议

[MIT](LICENSE) © 2027 Toolpath Lens contributors。你可以自由使用、修改、分发与商用，请保留版权与许可声明。

## 致谢

感谢 [Tesseract.js](https://github.com/naptha/tesseract.js)（本地 OCR 与语言模型）、[PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR)（PP-OCR 模型，Apache-2.0）、[ppu-paddle-ocr](https://github.com/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr)（浏览器/多端 PaddleOCR SDK，MIT）、[ONNX Runtime](https://onnxruntime.ai/)（WASM 推理）、[CodeMirror](https://codemirror.net/)（编辑器）、[Vite](https://vite.dev/)（构建与 PWA 插件）、[React](https://react.dev/)（界面）、[Lucide](https://lucide.dev/)（图标），以及 Workbox、Manrope 与 JetBrains Mono。没有这些开源工作，这个移动端实验不可能实现。
