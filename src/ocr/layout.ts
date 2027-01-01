/**
 * 版面分析：检测纵向分栏（多列程序显示 / 双栏程序单）。
 * 纯函数，可直接在 Node 单测；不依赖 DOM。
 */
export interface ColumnGutter {
  x0: number;
  x1: number;
}

export interface BoxLike {
  text?: string;
  box?: { x: number; y: number; width: number; height: number };
}

function validBox(box: BoxLike['box']): box is { x: number; y: number; width: number; height: number } {
  return !!box && Number.isFinite(box.x) && Number.isFinite(box.y) && Number.isFinite(box.width) && Number.isFinite(box.height) && box.height > 0;
}

/**
 * 基于 OCR 识别框的纵向覆盖率检测栏间空白。
 * 每个 x 位置累加「覆盖它的文本框高度」；真正的栏间空隙贯穿多行且覆盖很低，
 * 单个词间空格只会造成很窄的凹槽，可由最小宽度过滤。
 * 对同一视觉行被拆成多个识别框（如 G54 与 G00）不敏感。
 */
export function findBoxColumnBoundaries(items: BoxLike[], imageWidth?: number, imageHeight?: number): number[] {
  const boxed = items.filter((item) => validBox(item.box));
  if (boxed.length === 0) return [];
  let W = Number.isFinite(imageWidth) && (imageWidth ?? 0) > 0 ? Math.round(imageWidth as number) : 0;
  let H = Number.isFinite(imageHeight) && (imageHeight ?? 0) > 0 ? Math.round(imageHeight as number) : 0;
  if (!W) W = Math.ceil(Math.max(...boxed.map((item) => item.box!.x + item.box!.width)));
  if (!H) H = Math.ceil(Math.max(...boxed.map((item) => item.box!.y + item.box!.height)));
  if (W < 100 || H < 100) return [];
  const diff = new Float32Array(W + 1);
  for (const item of boxed) {
    const b = item.box!;
    const cy = b.y + b.height / 2;
    // 顶部/底部 UI 标题、状态栏与超宽横幅不参与栏间空隙判断。
    if (cy < H * 0.08 || cy > H * 0.92) continue;
    if (b.width > W * 0.55) continue;
    const x0 = Math.max(0, Math.floor(b.x));
    const x1 = Math.min(W, Math.ceil(b.x + b.width));
    if (x1 <= x0) continue;
    diff[x0] += b.height;
    diff[x1] -= b.height;
  }
  const coverage = new Float32Array(W);
  let cur = 0;
  let maxCov = 0;
  let total = 0;
  for (let x = 0; x < W; x++) {
    cur += diff[x];
    coverage[x] = cur;
    if (cur > maxCov) maxCov = cur;
    total += cur;
  }
  if (maxCov <= 0 || total <= 0) return [];
  const prefix = new Float64Array(W + 1);
  for (let x = 0; x < W; x++) prefix[x + 1] = prefix[x] + coverage[x];
  // 栏缝里可能被左右栏伸出的长注释少量穿过（低覆盖率，但通常不到 10%）；
  // 用 12% 阈值仍能可靠区分贯穿整列的空白与正常的满行代码。
  const lowLimit = maxCov * 0.12;
  const minWidth = Math.max(12, Math.round(W * 0.018));
  const start = Math.floor(W * 0.15);
  const end = Math.ceil(W * 0.85);
  const boundaries: number[] = [];
  let runStart = -1;
  for (let x = start; x <= end; x++) {
    const low = x < end && coverage[x] < lowLimit;
    if (low) {
      if (runStart < 0) runStart = x;
    } else if (runStart >= 0) {
      const x0 = runStart;
      const x1 = x;
      runStart = -1;
      if (x1 - x0 < minWidth) continue;
      const left = prefix[x0];
      const right = total - prefix[x1];
      if (left >= total * 0.08 && right >= total * 0.08) boundaries.push((x0 + x1) / 2);
    }
  }
  return boundaries;
}

/**
 * 基于图像灰度投影检测真正空白的纵向栏间空隙，用于在 Tesseract 置信度尚可时
 * 也识别出多栏版面并触发 PP-OCR 分栏复核。
 * 只在画面中部（20%–80% 宽度）查找，排除左右页边距与单词间的窄空格。
 */
export function findImageColumnGutters(gray: Uint8Array | Uint8ClampedArray, width: number, height: number): ColumnGutter[] {
  if (width < 100 || height < 100 || gray.length < width * height) return [];
  const hist = new Uint32Array(256);
  let min = 255;
  let max = 0;
  const totalPixels = width * height;
  for (let i = 0; i < totalPixels; i++) {
    const v = gray[i];
    hist[v]++;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const range = max - min;
  if (range < 16) return [];
  let acc = 0;
  let median = 0;
  const half = totalPixels / 2;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= half) { median = v; break; }
  }
  const threshold = Math.max(28, range * 0.14);
  const y0 = Math.floor(height * 0.08);
  const y1 = Math.max(y0 + 1, Math.floor(height * 0.92));
  const colInk = new Uint32Array(width);
  for (let y = y0; y < y1; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (Math.abs(gray[row + x] - median) > threshold) colInk[x]++;
    }
  }
  let maxInk = 0;
  let totalInk = 0;
  for (let x = 0; x < width; x++) {
    const v = colInk[x];
    if (v > maxInk) maxInk = v;
    totalInk += v;
  }
  if (maxInk <= 0 || totalInk <= 0) return [];
  const prefix = new Float64Array(width + 1);
  for (let x = 0; x < width; x++) prefix[x + 1] = prefix[x] + colInk[x];
  const lowLimit = maxInk * 0.05;
  const minWidth = Math.max(12, Math.round(width * 0.018));
  const start = Math.floor(width * 0.2);
  const end = Math.ceil(width * 0.8);
  const gutters: ColumnGutter[] = [];
  let runStart = -1;
  for (let x = start; x <= end; x++) {
    const low = x < end && colInk[x] < lowLimit;
    if (low) {
      if (runStart < 0) runStart = x;
    } else if (runStart >= 0) {
      const x0 = runStart;
      const x1 = x;
      runStart = -1;
      if (x1 - x0 < minWidth) continue;
      const left = prefix[x0];
      const right = totalInk - prefix[x1];
      if (left >= totalInk * 0.2 && right >= totalInk * 0.2) gutters.push({ x0, x1 });
    }
  }
  return gutters;
}
