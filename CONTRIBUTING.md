# 贡献指南 / Contributing

感谢你愿意改进刀路速览（Toolpath Lens）！这是一个面向车间现场的开源项目，代码之外，**脱敏的真实程序、机床手册依据、OCR 失败照片和移动端使用反馈**同样重要。

参与前请阅读 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) 与 [SECURITY.md](SECURITY.md)。涉及上机安全的缺陷或隐私问题不要公开提交 Issue，请走私下的安全披露流程。

## 开始之前

- 环境：Node.js >= 22、npm、Git；建议本机有 Chrome 或 Edge（用于浏览器冒烟与重新生成图标，可用 `CHROME_PATH` 指定路径）。
- 安装依赖：`npm install`。
- 生成 OCR 静态资源：`npm run setup:ocr`（`npm run dev` 与 `npm run build` 会自动执行；`public/ocr/` 是生成物，不提交）。
- 启动开发：`npm run dev`，默认监听局域网；电脑上打开 `http://localhost:5173`。
- 先搜索已有 Issue 与 [docs/ROADMAP.md](docs/ROADMAP.md)，避免重复工作；较大的改动建议先开 Feature Issue 说明场景和方案。

## 分支策略

- `main` 始终是可构建、可部署的主分支。提交前请在本地运行 `npm run test:run`、`npm run build` 与 `npm run e2e`；维护者应在 GitHub 仓库设置中为 `main` 启用分支保护。在线演示站点由 `gh-pages` 分支发布；启用 GitHub Actions 工作流后，建议改为要求 CI 通过。
- 所有改动通过短生命周期分支和 PR 合入，建议命名：
  - `feat/<scope>-<issue>`：新功能，如 `feat/okuma-g56`、`feat/ocr-deskew`；
  - `fix/<scope>-<issue>`：修复，如 `fix/arc-r-full-circle`；
  - `docs/...`、`test/...`、`refactor/...`、`chore/...`。
- 从最新 `main` 开分支，保持 PR 聚焦；大型重构拆分为可独立验证的步骤。合并后请删除分支。
- 维护者发布版本时在 `main` 上更新 `CHANGELOG.md` 与 `package.json` 版本号，并打 `vX.Y.Z` 标签（SemVer）。

## 提交规范（Conventional Commits）

提交信息和 PR 标题都采用 `<type>(<scope>): <subject>`，例如：

- `feat(core): support G73 chip-break cycle`
- `fix(ocr): keep decimal point after O/0 cleanup`
- `docs(readme): clarify Mazak EIA/ISO scope`
- `test(viewer): cover rapid-layer toggle`
- 破坏性变更在 `type` 后加 `!`，并在正文写 `BREAKING CHANGE:`；
- 常用 `type`：`feat`、`fix`、`docs`、`style`、`refactor`、`perf`、`test`、`build`、`ci`、`chore`、`revert`；
- 常用 `scope`：`core`、`ocr`、`viewer`、`editor`、`pwa`、`docs`、`ci`。

说明“为什么”比只写“改了什么”更重要；引用 Issue 用 `Closes #123`。PR 默认 squash 合并，合并后的标题遵守同一规范。

## 提交前检查

```bash
npm run test:run     # 单元测试（Vitest）
npm run typecheck    # tsc --noEmit
npm run build        # 类型检查 + 生产构建 + Workbox 预缓存清单
```

- 如改动了交互或布局，请在约 390×844 的手机宽度和桌面宽度自测，并在 PR 中附截图（不含敏感程序）；
- 如改动了 PWA、资源路径或构建配置，请用 `npm run preview` 验证 Service Worker、离线加载以及 `VITE_BASE` 子路径；
- 不要提交 `dist/`、`public/ocr/`、`node_modules/`、浏览器配置或测试下载物；
- 提交依赖变更时同步提交 `package-lock.json`；不要手工编辑生成文件。

## 如何新增一种机床方言

新增方言不是只加一个名称。请按“类型 → 档案与识别 → 解析/模拟 → 样例与测试 → 文档”的顺序提交，并在 PR 中附上**公开的控制器手册/操作说明书出处**（型号、软件版本、章节或链接）。

1. **登记类型**：在 `src/core/types.ts` 的 `MachineId` 中加入稳定的小写 id，并检查 `MachineProfile` 是否能表达其差异。
2. **填写方言档案与识别规则**：在 `src/core/dialects.ts` 中：
   - 将 id 加入 `MACHINE_IDS`；
   - 在 `PROFILES` 中添加 `name`、`shortName`、`family`、`accent`、`notes`、`supported` 与 `unsupported`；`PROFILE_MAP` 会自动生成；
   - 在 `DETECTION_RULES` 中补充有辨识度的程序头/指令规则与 `evidence` 文案，注意分值不要压过更明确的特征。
   - `detectDialect` 的排序、置信度与并列兜底必须保持确定性；通用 ISO 无特征时默认按发那科处理，不要悄悄改变该约定。
3. **扩展解析与模拟**：在 `src/core/` 的解析/模拟实现中处理该系统的 G/M 代码、坐标约定、固定循环或子程序语法。**不认识的指令要产生诊断并安全跳过，不能默默忽略或猜测运动。** 涉及刀具长度/半径补偿时明确是“只记录”还是参与刀路几何，保持与档案描述一致。
4. **加入测试**：在 `tests/core/` 新增用例，至少包括：
   - 方言识别命中与识别依据、无特征时的默认行为；
   - 一段最小程序的刀路终点、关键统计与诊断；
   - 负例：不属于该方言的相似代码不应误判，未支持代码应产生 warning/error 而不是假刀路。
5. **补样例**：如对用户有演示价值，在 `src/core/samples.ts` 添加可运行的示例程序（注释中标注系统与范围），保持简短、无厂家手册整段复制。
6. **更新文档**：同步 README 的“支持的机床与语法范围”矩阵、必要的 `docs/ARCHITECTURE.md` 与 `CHANGELOG.md`。
7. **确认界面**：设置页会从 `MACHINE_PROFILES` 渲染方言列表；确认新 id 在设置、诊断标题和刀路页都能显示，不需要保留未映射的硬编码。

### 方言的诚实边界

- **EIA/ISO 不等于会话式编程**：Mazatrol、Okuma OSP 对话式编程等需要单独立项与资料，不要在文档中把“名称识别”写成“解析支持”；
- 某个系统的 G 代码编号可能与另一系统冲突。解析必须以所选方言为准，不要用“纯数字匹配所有系统”的方式糊弄；
- 找不到可靠资料时，先写 Issue 收集脱敏样例和手册依据，再实现。不要凭记忆添加高风险循环。

## 如何新增 G 代码语义或固定循环

- 先判断是“方言通用”还是“某系统专用”，并确定所需的参数、平面、模态状态、单位与 Gm 代码；
- 为每个移动生成 `ToolpathMove` 时保持统一约定：工件坐标系、mm、`points` 至少包含首尾，`line` 为源代码原始行号（1 开始），`block` 便于回放提示；
- 圆弧必须有最小半径/零半径/起点终点不重合时缺 R/IJK 等错误保护，不能让 NaN 进入渲染；
- 固定循环要覆盖取消（如 G80）、G98/G99 返回高度、`L` 次数和模态续孔，并写明不支持的回退行为；
- 新增或修改行为必须加 Vitest 用例；涉及视觉呈现时再补充浏览器冒烟验证。

## 如何贡献 OCR 样本与清洗规则

照片识别是本项目最容易受真实场景影响的环节。欢迎贡献：

- **可公开的脱敏样本**：自己拍摄/绘制并有权公开的屏幕、纸张或打印程序照片，去除 EXIF（设备、GPS）、裁掉人员与工单信息，分辨率适中即可；不要提交客户图纸、完整生产程序或涉密工艺参数；
- **合成样本**：用等宽字体渲染的倾斜、反光、模糊、低对比度 G 代码图片，便于稳定复现；
- **失败案例**：说明期望文本、实际识别结果、设备/浏览器和拍摄条件。

建议把样本放在 `tests/fixtures/ocr/<case>/` 下（如该目录尚未建立可在 PR 中新建），包含图片、期望的清洗后代码和 `README` 说明来源/许可；不要提交大型视频或未脱敏数据。

代码层面的改动：

1. **文本清洗**：`src/ocr/clean.ts` 负责把 Tesseract 输出规范为可编辑的 G 代码。新增混淆修正时必须给出“为什么在这个上下文中成立”的规则，同时补充正例与反例。典型风险：小数点、负号、`O/0`、`I/1`、`S/5`、`B/8` 与注释内容；不要为了提分而破坏合法地址。
2. **清洗测试**：在 `tests/ocr/clean.test.ts` 增加输入/期望行、置信度、校正计数与警告；先在 Issue/PR 描述中列出实际 OCR 原文。
3. **图像预处理与引擎**：相关实现位于 `src/ocr/`。保持无网络上传、本地 WASM、可取消或可重入（避免手机上重复启动 worker），并更新 `OcrProgress` 阶段；增加样本前后对比。
4. **资源与离线**：新语言包/核心文件必须通过 `scripts/setup-ocr-assets.mjs` 复制到 `public/ocr/`，并被 Workbox 预缓存；更新 `vite.config.ts` 的缓存上限/glob 时需要说明体积影响；不要引用 CDN；
5. **人工校对优先**：识别结果在导入前必须可检查、可修改；不要引入自动覆盖用户程序的行为。

## Issue 与 PR

- 使用仓库的 Bug / Feature 模板，提供最小复现程序（脱敏）或照片描述、浏览器/手机型号、是否离线、机床方言；
- 一个 PR 解决一个明确问题，附测试结果；UI 改动附手机截图；
- 新增第三方素材（字体、模型、代码）必须说明许可并更新致谢或 NOTICE；
- 提交即表示你同意以 MIT 许可贡献你的代码与文档；请勿提交你无权公开的内容。

## 建议的标签体系

维护者可使用：`bug`、`enhancement`、`core`、`ocr`、`viewer`、`ui`、`docs`、`pwa`、`safety`、`good first issue`、`help wanted`、`blocked`、`needs-sample`。里程碑可按 `v0.1.x`、`v0.2` 规划；路线图本身以 [docs/ROADMAP.md](docs/ROADMAP.md) 为准。

## 发布流程（维护者）

1. 确认测试与构建通过、CHANGELOG 已更新；
2. 更新 `package.json` 版本并提交；
3. 打标签并推送：`git tag v0.1.0 && git push origin v0.1.0`；
4. 当前由 `gh-pages` 分支发布静态站点（构建时设置 `VITE_BASE=/toolpath-lens/`）；如已启用 Pages 工作流，推送 `main` 会自动部署。创建 GitHub Release 时附上变更摘要与已知限制；
5. 发布后验证手机上的安装提示、离线缓存和“拍照识程序”快捷方式。

再次感谢你的贡献——愿每一段刀路都清楚、可解释、可校对。
