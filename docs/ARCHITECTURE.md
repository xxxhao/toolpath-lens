# 架构说明 / Architecture

本文说明刀路速览 0.1.0 的模块边界、数据流和扩展点。项目是一个**纯前端、离线优先的 PWA**：没有后端服务、账号系统或云端 AI；构建后的静态文件即可运行。

## 1. 设计原则

1. **Local-first**：程序编辑、OCR、刀路计算、文件库都在手机浏览器内完成；网络只用于首次加载页面与 OCR 静态资源。
2. **核心可单测**：`src/core/` 是不依赖 DOM 的 TypeScript 模块，输入程序文本与选项，输出确定性的刀路、统计和诊断。
3. **契约先行**：界面、模拟器和可视化共享 `src/core/types.ts` 中的 `SimulationResult` / `ToolpathMove` / `SimDiagnostic`，避免 UI 反向依赖解析细节。
4. **不假装理解**：超出方言子集的指令、宏、未知循环与无法计算的圆弧必须变成可见诊断，不产生猜测性刀路；界面不会把“未发现语法问题”表述成“上机安全”。
5. **移动端优先**：编辑器、拍照、校对、回放都能单手操作；安全区域、独立窗口（standalone）和触控手势是默认场景，桌面只是宽屏增强。

## 2. 模块地图

```mermaid
flowchart TD
  subgraph Device[手机浏览器 / 已安装 PWA]
    APP[App.tsx<br/>页面编排与工作流状态]
    EDITOR[CodeEditor.tsx<br/>CodeMirror 6]
    FILES[FilesScreen.tsx]
    SETTINGS[SettingsSheet.tsx]
    OCRUI[OcrScreen.tsx]
    PRE[ocr/preprocess.ts<br/>prepareImage + Sauvola]
    REC[ocr 识别模块<br/>Tesseract.js worker]
    CLEAN[ocr/clean.ts<br/>G 代码清洗]
    CORE[core/index.ts<br/>simulateProgram]
    STORE[lib/storage.ts<br/>localStorage 文件库]
    PATH[PathScreen.tsx<br/>回放与诊断]
    VIEW[ToolpathViewer.tsx<br/>Canvas 2D 刀路视图]
    ASSETS[public/ocr<br/>worker / core wasm.js / eng.traineddata.gz]

    U[用户] --> APP
    APP --> EDITOR
    APP --> FILES
    APP --> SETTINGS
    APP --> OCRUI
    OCRUI --> PRE --> REC --> CLEAN
    REC -. 按 URL 加载 .-> ASSETS
    OCRUI -->|校对后的 code| APP
    APP -->|code + machine + offsets| CORE
    CORE -->|SimulationResult| APP
    APP --> PATH --> VIEW
    APP <-->|ProgramDoc[] / activeId| STORE
  end
```

网络边界上，浏览器还负责下载 `index.html`、JS/CSS、字体、图标与 `public/ocr/` 资源；之后 Service Worker 从本机缓存提供它们。没有任何模块向 AI、遥测或第三方分析服务发送程序、照片或日志。

## 3. 领域契约

`src/core/types.ts` 是跨模块契约：

| 类型 | 作用 |
| --- | --- |
| `MachineId` / `MachineSelection` | 四种方言 id 与 `auto` 选择 |
| `Vec3` | 渲染坐标系中的轴坐标，单位 mm |
| `ToolpathMove` | 一段可回放运动：`kind`、起终点、采样点 `points`、源行号 `line`、原始块 `block`、刀具/主轴/进给、`gcode`、`isCut`、`isCycle`、时长与长度 |
| `SimDiagnostic` | 行级或全局问题：`severity`（error / warning / info）、稳定 `code`、`message`、`line`、可选 `hint` |
| `SimStats` | 行数、移动数、切削/快速/圆弧/循环统计、刀具列表、包围盒、估算时长、程序结束标记 |
| `SimulationResult` | 模拟器对外唯一结果：`moves`、`diagnostics`、`stats`、命中的 `machine`、来源、识别结果 `detection` 与 `dialectNote` |
| `MachineProfile` | 设置页可直接渲染的方言元数据：名称、系列、强调色、已支持/不支持列表 |

模拟器输出约定：

- 长度统一为 **mm**；G20 英寸输入在解析阶段换算，绘图端不关心单位；
- 坐标为**工件坐标系**（当前激活的 G54–G59 等偏置减去后的坐标），z 轴向上为正；模拟初始时机床位于 G54 工件零点，因此绘图从 `(0, 0, 0)` 出发；切换偏置或 G52 时路径会反映坐标变化，G53 通过机床坐标换算回绘图坐标；
- `points` 至少包含 `start` 与 `end`，圆弧按允许弦差离散为折线，循环动作拆成多个 `ToolpathMove`（快速定位、切入、退刀等），所有段共享源行号，便于从诊断跳转；
- `source line` 从 1 开始，与编辑器和 OCR 校对区的行号对应；`line = 0` 用于全局问题；
- 模拟器不修改输入文本，不保留随机状态，同一输入和选项应得到相同结果。

## 4. CNC 解析与刀路模拟（`src/core/`）

### 4.1 方言档案与识别

`src/core/dialects.ts` 集中维护：

- `MACHINE_PROFILES` / `getMachineProfile(id)`：发那科 Fanuc、马扎克 Mazak EIA/ISO、大隈 Okuma OSP、兄弟 Brother 的显示信息与支持边界；
- `MACHINE_IDS`：设置页和检测排序的稳定顺序；
- `DETECTION_RULES` 与 `detectDialect(code)`：按程序头（`$O....MIN%`、`%`/`Oxxxx`）、注释里的系统名、`G15 Hn` / `G56 Hn`、`CALL`/`RTS` 等特征打分，返回 id、置信度、依据与排序；没有明显特征时默认按发那科通用 ISO 处理，并在 evidence 中说明。

手动选择方言会覆盖自动识别。自动识别只是解析提示，不等于测得了控制器型号。

### 4.2 解析与执行模型

`simulateProgram(code, { machine, offsets })` 由 `src/core/index.ts` 导出，是界面的唯一入口。内部流程：

1. 统一换行、受控地解析每个程序块（去注释、保留行号、按字母地址拆词）；
2. 先确定方言（显式选择或自动识别），再按该方言解释 G/M 代码，避免不同系统的编号冲突被错误合并；
3. 用模态状态机维护插补模式、平面（G17/G18/G19）、单位（G20/G21）、绝对/增量（G90/G91）、进给与主轴、刀具、坐标偏置、固定循环与返回平面；
4. 生成直线/圆弧/循环/子程序调用的逐段 `ToolpathMove`，同步累计统计与包围盒；
5. 无法解释的代码、缺少参数、非法圆弧、越界递归或超出保护上限转换成诊断；程序不会因单个错误块而静默“成功”。

支持矩阵和已知边界见 README；实现时应以 `MACHINE_PROFILES` 中的 `supported` / `unsupported` 与 `tests/` 中的回归用例为准。典型能力包括：

- G0/G1/G2/G3、XY/XZ/YZ 平面（I/J/K 或 R 圆弧、整圆与螺旋）；
- 公英制、绝对/增量、G54–G59 工件偏置、G53/G28/G30 等坐标操作（不同方言按各自语义处理）；
- 常用固定循环与 G80/G98/G99；G73/G74/G76–G89 等按方言与已实现子集决定，未实现的循环给 warning；
- 同一文本内的 O 字子程序：M98/M99、M198 文本内调用（外部文件不会被加载，会给出提示）以及大隈的 `CALL Oxxxx` / `RTS`；设有 8 层递归深度、120000 段移动和 200000 个执行步数的保护上限，避免病态程序卡死手机；
- 大隈 `G15 Hn` 映射到对应工作坐标（H01 对应 G54 类偏置），`G56 Hn` 只记录长度补偿，不改变可见刀路几何；G50/G51 在 Okuma 下不等同缩放；
- G43/G49、G40/G41/G42 等以“记录/提示”为主，不做半径补偿几何偏移。

### 4.3 示例程序

`src/core/samples.ts` 内置可运行的脱敏示例：Fanuc 支架轮廓与 G83、Fanuc G91 子程序往复、Mazak 盖板轮廓/整圆/G81、Okuma `CALL/RTS` 安装板、Brother G73 传感器支架。示例既用于文件库“添加模板”，也作为冒烟内容；不是控制器认证样本。

## 5. 本地 OCR（`src/ocr/` + `OcrScreen`）

### 5.1 静态资源与离线

- `scripts/setup-ocr-assets.mjs` 在 `npm run setup:ocr` / `predev` / `prebuild` 时，把 `tesseract.js/dist/worker.min.js`、三个 LSTM WASM 核心（scalar、SIMD、relaxed-SIMD）和 `eng.traineddata.gz`（`best_int` 量化模型）复制到 `public/ocr/`；同时从 `onnxruntime-web/dist` 复制 WASM-only 运行时（`ort-wasm-simd-threaded.mjs/.wasm`），并准备 PP-OCRv5 English mobile、PP-OCRv6 tiny 模型与词典到 `public/ocr/ppu/`；PP-OCR 模型首次下载到 `.cache/ocr-ppu/`（已被 ignore），之后离线复用；
- Tesseract 资源由 `workerPath` / `corePath` / `langPath` 按同源 URL 加载；PP-OCR 走 `ppu-paddle-ocr/web` 动态导入，模型、词典与 ORT WASM 全部以同源静态 URL（`import.meta.env.BASE_URL` + `ocr/ppu/`）读取，图片不离开设备；`public/ocr/` 被 `.gitignore` 忽略，克隆后由脚本生成；
- Workbox 预缓存上述全部文件（含 `.ort`、`.wasm`、`.mjs`、`.txt`，单文件上限 16 MB 覆盖约 14.8 MB 的 ORT WASM 与 8 MB 模型），因此离线识别与增强复核不依赖 CDN。完整离线缓存约 49 MB。更换语言/模型/核心时需同步修改复制脚本、缓存 glob 与大小上限；
- `OcrProgress` 将阶段分为 `loading`、`preprocess`、`recognizing`、`cleaning`、`done`、`error`，供界面显示真实进度，不模拟进度条。

### 5.2 图像预处理

`src/ocr/preprocess.ts` 的图片 → Canvas 管线（`loadImageToCanvas`、`prepareImage`）在浏览器内完成：

1. 图片解码与分辨率适配：长边 ≥1500 px 的图保持原分辨率（超大图等比降采样至默认最长边 2200 px），长边 <1500 px 的小图按最多 2× 放大，控制内存、耗时并避免过度放大产生的识别伪影；
2. 可选手动旋转（0/90/180/270 或任意角度）；
3. 灰度化、按百分位裁剪后的对比度拉伸（默认 1.5%–98.5%）与可调对比度 1–3×；
4. 可选的投影轮廓估计纠偏（默认上限 10°）：对全部墨迹像素蓄水池均匀抽样（最多 20 万点）、0.2° 细化，并要求最优点相对 0° 至少有 9% 的投影集中度提升，避免网格混叠与低对比度阴影误判；结果大于 0.18° 才旋转；
5. 根据灰度中位数自动判断深底浅字/浅底深字，或尊重用户的显式反相；
6. 在 `threshold` 为真时执行基于积分图的 Sauvola 自适应阈值，输出高对比度黑白画布供 OCR 使用；
7. 返回处理画布及 `PreprocessMeta`（源/结果尺寸、旋转、纠偏角、反相、对比度与阈值参数），便于调试与界面提示。

这些步骤对倾斜打印纸、屏幕摩尔纹和车间反光只能改善、不能保证；预处理结果不是对识别正确性的证明。

### 5.3 识别与文本清洗

- `src/ocr/recognizer.ts` 的 `recognizeGcode(source, options)` 通过 `resolveOcrAssetDir()` 把资源目录解析为同源绝对 URL（默认读取 Vite 的 `BASE_URL`，自动兼容 Pages 子路径），以 `createWorker('eng', OEM.LSTM_ONLY, { workerPath, corePath, langPath, gzip: true })` 初始化**单例** Worker；Worker 串行处理识别队列、支持 `AbortSignal` 取消，失败或取消后会销毁并在下次调用时重建；
- 参数设置为 `PSM.SINGLE_BLOCK`、把 `tessedit_char_whitelist` 限制到 G 代码所需的大写字母、数字与标点（末尾保留空格，避免词粘连），并保留词间空格供后续清洗；`recognizeGcode` 返回 `{ result, enhancedDataUrl, meta }`，其中 `enhancedDataUrl` 仅是本机预览用的 JPEG/PNG data URL，不产生网络请求；
- `src/ocr/smart.ts` 的 `recognizeGcodeSmart` 是界面调用的入口：先跑 Tesseract；`shouldTryPaddle` 在置信度低于 70%、存在空/无效行（≥12%）或丢弃字符过多时触发增强；`detectTwoColumnLayout(source)` 还会用图像投影检测明显纵向栏缝——即使 Tesseract 置信度尚可，双栏版面也走 PP-OCR 分栏复核，避免两栏被拼进同一行；
- PP-OCR 路径按输入灰度中位数选模型（中位数 <110 的深色机床屏幕用 PP-OCRv5 English mobile；浅色程序单用 PP-OCRv6 tiny）；先将输入解码到最长边 1800、应用手动旋转、灰度化 + min/max 自动对比度（必要时应用 Tesseract 的显著纠偏角 ≥2.5°），再用 `mergePaddleItemsToLines(items,width,height)` 把文本框聚类为视觉行：`src/ocr/layout.ts` 的 `findBoxColumnBoundaries` 对每个 x 累计覆盖文本框高度，找出贯穿多行的低覆盖栏缝（低于最大覆盖 12%、宽度 ≥1.8% 图宽，可容忍个别长注释伸入），按文本框左边缘分到各栏；逐栏按纵向重叠 ≥65%（分母取行内中位高度，避免小标点把 minH 拉低导致串行）聚类并按 x 拼接，**先左栏从上到下再接右栏从上到下**；`filterProgramLines` 过滤标题栏/中文状态/混合百分比 UI 行；最后用 `scoreOcrResult` 对比 Tesseract 与 PP-OCR 清洗结果，选质量更高者（PP-OCR 失败或质量不占优时保留 Tesseract 结果）。PP-OCR 资产并发懒加载并缓存 Service 实例，不用 WebGPU，固定 WASM；
- `src/ocr/clean.ts` 负责把 OCR 文本还原为可编辑 G 代码：统一全角/异常字符、规范化空白、逐块扫描地址字母与数字、依据上下文修正 `O↔0`、`I/l↔1`、`S↔5`、`B↔8` 等常见混淆，并保护小数点、正负号与括号注释；对 G2/G3 行中无法归属的裸数字按保守规则补回缺失的 I/J 圆心地址（已有地址时不重复插入）；无法可信修复或丢弃字符的行会保留可见问题、给出提示并降低置信度；
- 针对点阵屏幕的额外清洗：把 `×`/`✕`/`╳` 归一化为 `X`、`￥`/`¥` 为 `Y`；在代码部分修复 `G01` 后紧接被读成 `6/C` 的下一段 G 地址（如 `G01691X → G01G91X`），以及 `G43/G44` 后紧跟被读成 `7/2` 的 Z 地址（如 `G43761.68 → G43Z61.68`）；无 X/Y 的整圆圆弧也会补回被读成裸数字的 I；代码区还会把被读成 `V` 的 `Y`、被读成 `%` 的 `X` 还原，修复行首 `00x/C0x → G0x` 及 `G02/G03` 中 X 值与下一坐标粘连时补回的 `Y`（括号注释内不修改）；屏幕顶部 EIA / 倍率栏会被过滤；所有修复计入 `corrections` 并保留警告/丢弃字符提示；
- `cleanOcrLine(rawLine, tesseractConfidence)` 返回清理后的代码行、校正数量、原始文本与行置信度；`convertOcrText(rawText, tesseractLines)` 汇总成 `OcrResult`（`rawText`、`code`、行列表、加权置信度、`removedChars`、`corrections`、`warnings`、耗时）；
- 选图后先由 `ImagePreviewConfirm` 全屏放大确认：双指捏合、鼠标滚轮、+/− 与适应按钮缩放，拖动查看细节，可重新选择；点确认后才进入 `ImageCropper` 手动截取，避免一点就选；
- `OcrScreen` 展示原图/增强预览、进度、整体置信度与清洗计数、本地引擎标签（Tesseract 或 PP-OCR 屏幕文字增强）、校对提醒、可编辑的 G 代码，并可展开查看本次 OCR 的原始输出；**导入操作必须由用户确认**，不会自动覆盖已有程序。

### 5.4 从识别到刀路

`OcrScreen` 的 `onApply({ code, confidence })` 交给 `App`；`App.handleOcrApply` 用 `code` 新建一个 `origin: 'ocr'` 的 `ProgramDoc`，命名类似“拍照识别-MMDDhhmm.nc”，切换到“刀路”页进行自动模拟。识别结果和原图不会绕过文件库自动覆盖已有程序。

## 6. 界面状态与回放（`src/App.tsx`、`components/`、`lib/`）

### 6.1 App 工作流

- 启动时 `loadWorkspace()` 从 `localStorage` 键 `toolpath-lens:workspace:v1` 读取 `{ v, activeId, programs }`；缺失或损坏时回到内置示例（由 `src/lib/storage.ts` 处理）；
- `ProgramDoc` 包含 `id`、`name`、`code`、`machine`、`offsets`、时间戳与 `origin`；
- 代码、方言或偏置变化后，约 170 ms 防抖计算 `simulateProgram` 并记忆化；保存另经约 260 ms 防抖写入本地存储，失败时会提示存储空间问题；
- 标签页为 `code` / `path` / `ocr` / `files`，与查询参数 `?tab=ocr` 双向同步（PWA 快捷方式依赖它）；
- 安装流程监听 `beforeinstallprompt`，在可用时展示“安装”；离线状态由 `online/offline` 事件驱动。

### 6.2 编辑器

`CodeEditor.tsx` 封装 CodeMirror 6：本地 G 代码高亮、行号、手机友好的触控与滚动；通过 `CodeEditorHandle` 暴露跳转/选中行能力，诊断点击后由 `App` 切到代码页并定位到 `line`。

### 6.3 刀路与回放

- `PathScreen.tsx` 持有回放状态：`viewMode`（3D / XY / XZ / YZ）、图层开关、`playing`、`playhead`、速度档位（`SPEEDS = [0.25, 0.5, 1, 2, 5, 10, 20, 60, 200]`，默认 5×，−/+ 按钮与滑块都更新 `speedIndex`）与 `fitSignal`；
- `src/lib/path.ts` 将 `moves` 转成时长权重：`buildPlaybackCumulative` 建立前缀和，`locatePlayback` 二分查找当前段与段内进度，`interpolateMovePoint` 沿 `points` 按弧长插值当前坐标；`requestAnimationFrame` 推进播放头（`dt * speed`），速度档位改变时间缩放，播放中切换立即生效；
- `ToolpathViewer.tsx` 是纯 Canvas 2D 渲染器，不依赖 WebGL：接收 `moves`、`currentMoveIndex`、`currentProgress`、`viewMode`、`showRapid`、`showFeed`、`showGrid` 与 `fitSignal`，内部做 DPR 适配、ResizeObserver、自适应缩放、平移/缩放与 3D 轨道旋转（指针单指拖动、双指手势与滚轮）；按 `kind` 着色/虚线区分快速、切削、圆弧、下刀与循环，并绘制当前刀具位置；
- `DiagnosticsPanel` 按 error → warning → info、再按行号排序，点击可跳到源行；
- 回放时间与统计都来自模拟结果，是估算值而非机床上真实循环时间（未建模加减速、换刀、主轴启停等）。

### 6.4 文件库与设置

- `FilesScreen.tsx` 列出本地程序、内置示例、导入与导出；导入限制 5 MB 文本，支持 UTF-8（去 BOM），失败时尝试 `gb18030` 解码以兼容部分车间文本文件（见 `lib/storage.ts`）；
- `SettingsSheet.tsx` 渲染自动识别与四个方言的 `MACHINE_PROFILES`、检测证据/置信度、支持范围详情，以及 G54–G59 的 X/Y/Z 偏置输入（单位 mm）；
- 用户输入的偏置/方言写回当前 `ProgramDoc`，参与下一次模拟。

## 7. PWA 与构建（`vite.config.ts`、`scripts/`）

- **Vite + React 插件**：`base` 来自 `VITE_BASE`（默认 `/`，GitHub Pages 为 `/toolpath-lens/`）；`npm run build` 先执行 `tsc --noEmit`，再执行 Vite 构建；
- **vite-plugin-pwa 2 / Workbox generateSW**：`registerType: 'autoUpdate'`，`injectRegister: 'auto'`，构建时生成 `manifest.webmanifest`、`registerSW.js` 与 `sw.js`；
- **预缓存**：`globPatterns` 覆盖 JS/CSS/HTML/SVG/PNG/ICO/字体/JSON/WASM/GZ/TXT；单文件上限 16 MiB；`cleanupOutdatedCaches`、`clientsClaim`、`skipWaiting` 启用；`navigateFallback: 'index.html'` 支持离线深链接和 `?tab=ocr`；
- **Manifest**：中文名称与短名称、standalone、`orientation: any`、主题色/背景色 `#0b1117`、192/512 any 与 512 maskable 图标，以及 `?tab=ocr` 的“拍照识程序”快捷方式；图标由 `scripts/generate-icons.mjs` 从 SVG 构图通过本机 Chrome/Edge 渲染为 PNG；
- **OCR 资源与 Service Worker 的关系**：`public/ocr` 在构建时原样复制到 `dist/ocr`，Workbox 只把它们当作静态文件加入 revision 清单。Tesseract.js 的 worker 不是应用源码入口，不会被 Vite 再次编译；
- **子路径注意**：`index.html` 的静态图标链接应使用 Vite 的 `%BASE_URL%` 或相对路径，避免 `/toolpath-lens/` 部署时 404；运行时 Tesseract 资源基路径必须基于 `import.meta.env.BASE_URL`；
- **开发环境**：为保持调试确定性，PWA 的 Service Worker 仅在 production build 启用（`devOptions.enabled: false`）。离线验收请用 `npm run build && npm run preview`（在 `localhost`）或 HTTPS 部署。

## 8. 扩展点

| 需求 | 修改位置 | 备注 |
| --- | --- | --- |
| 新机床方言 | `src/core/types.ts` 的 `MachineId`；`dialects.ts` 的 `MACHINE_IDS` / `PROFILES` / `DETECTION_RULES`；`src/core/` 的解析模拟；`samples.ts` 与 `tests/core/`；README 矩阵 | 必须附手册依据与识别/不误判测试；详见 [CONTRIBUTING.md](../CONTRIBUTING.md#如何新增一种机床方言) |
| 新 G 代码/固定循环 | `src/core/` 的语法处理、模态状态与移动生成；`tests/core/` | 以诊断代替猜测；不要改变 `ToolpathMove` 语义，如确需修改契约需同步 viewer 与测试 |
| 新 OCR 规则 | `src/ocr/clean.ts`、`tests/ocr/clean.test.ts` | 每一条混淆修正都要有上下文条件与反例 |
| 新图像增强 | `src/ocr/preprocess.ts`、`ImageEnhanceOptions`、`OcrScreen` 控件、`tests/ocr/preprocess.test.ts` | 保持纯本机 Canvas 处理与内存上限 |
| 新语言/模型 | `scripts/setup-ocr-assets.mjs`、Tesseract 选项、`vite.config.ts` 预缓存配置 | 注意体积与首次加载时间；不要把模型换成在线服务 |
| 新刀路视图/渲染 | `ToolpathViewer.tsx`、`PathScreen.tsx`、`lib/path.ts` | 优先保持 Canvas 2D 与移动端帧率；使用契约中的 mm 坐标 |
| 视觉与品牌 | `scripts/generate-icons.mjs`、`public/icons/`、`vite.config.ts` 的 manifest | 图标脚本需要本机 Chrome/Edge，自动化流程默认不重新生成而直接使用提交的 PNG/SVG |

## 9. 测试与持续集成

- **单元测试（Vitest，160 项）**：`tests/core/` 覆盖方言、直线/圆弧/整圆/螺旋、公英制、固定循环、子程序、偏置与诊断；`tests/ocr/` 覆盖文本清洗（含 Y→V、X→%、圆弧坐标粘连等修复）、图像预处理、手动裁剪、PP-OCR 行合并（含小标点防串行）、双栏检测（含长注释伸入栏缝）及结果质量阈值。运行 `npm run test:run`；
- **类型检查**：`npm run typecheck`（`tsc --noEmit`）；
- **E2E 冒烟**：`npm run e2e` 自动构建生产包并验证桌面/手机界面、回放速度条（0.25×–200×）、四种方言、选图后放大确认预览（按钮/滚轮缩放、确认前不裁剪）、OCR（含双栏程序先左后右拼接）、导入导出与离线 PWA；脚本位于 `scripts/e2e-smoke.mjs`；
- **持续集成与部署**：CI 与 Pages 的 Actions 工作流定义保存在本地 `ci-workflows` 分支，需由具备 GitHub `workflow` 权限的账号补充到 `.github/workflows/` 后启用；当前在线站点由 `gh-pages` 分支的静态构建发布。

## 10. 已知限制与威胁模型

架构上故意没有：后端、遥测、远程文件同步、机床连接/下发、真正的碰撞检测与材料去除、宏执行器。手机浏览器不是实时控制器，刀路视图仅作视觉预演；OCR 和解析都可能出错。完整边界与安全报告渠道见 [SECURITY.md](../SECURITY.md) 与 [README](../README.md#安全声明请先读)。

路线图见 [docs/ROADMAP.md](ROADMAP.md)。
