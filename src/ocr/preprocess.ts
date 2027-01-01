/**
 * 本地图像预处理：解码 → 缩放 → 旋转/纠偏 → 灰度 → 对比度 → 反相 → 可选二值化。
 * 全部在浏览器 Canvas 上完成，不依赖网络或外部库；纯函数部分可在 Node 单测。
 */
import type { ImageEnhanceOptions } from './types';

export interface PreprocessMeta {
  sourceWidth: number;
  sourceHeight: number;
  width: number;
  height: number;
  /** 相对原图的缩放倍数（含降采样/小图放大）。 */
  scale: number;
  /** 手动旋转角度（度，顺时针）。 */
  rotate: number;
  /** 自动纠偏检测到的旋转角度（度，顺时针，已应用到图像）。 */
  deskewAngle: number;
  /** 实际应用的反相状态（未显式指定时深色背景会自动反相）。 */
  invert: boolean;
  threshold: boolean;
  contrast: number;
  elapsedMs: number;
}

export interface PreparedImage {
  canvas: HTMLCanvasElement;
  meta: PreprocessMeta;
}

export type ImageSource = Blob | HTMLImageElement | HTMLCanvasElement;

export interface PrepareOptions extends ImageEnhanceOptions {
  /** 最大边像素，默认 2200，兼顾手机内存与 Tesseract 识别率。 */
  maxDimension?: number;
  onProgress?: (percent: number, message: string) => void;
}

export interface StretchRange {
  low: number;
  high: number;
}

export type GrayscaleData = Uint8Array | Uint8ClampedArray;

export const DEFAULT_MAX_DIMENSION = 2200;

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function luminance(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/** 计算 1% / 99% 分位亮度，用于拉伸褪色照片的对比度。 */
export function computeStretchRange(gray: GrayscaleData, lowRatio = 0.015, highRatio = 0.985): StretchRange {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  if (total === 0) return { low: 0, high: 255 };
  const loTarget = total * lowRatio;
  const hiTarget = total * highRatio;
  let acc = 0;
  let low = 0;
  let high = 255;
  let foundLow = false;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (!foundLow && acc >= loTarget) { low = v; foundLow = true; }
    if (acc >= hiTarget) { high = v; break; }
  }
  if (high - low < 8) {
    let min = 255;
    let max = 0;
    for (let v = 0; v < 256; v++) if (hist[v]) { if (v < min) min = v; if (v > max) max = v; }
    low = min;
    high = max;
  }
  if (high - low < 4) return { low: 0, high: 255 };
  return { low, high };
}

/** 拉伸对比度；contrast 为 1..3 的额外对比度系数（围绕 128 调整）。 */
export function applyContrastStretch(gray: GrayscaleData, range: StretchRange, contrast = 1): Uint8ClampedArray {
  const out = new Uint8ClampedArray(gray.length);
  const denom = Math.max(1, range.high - range.low);
  const k = Math.min(3, Math.max(1, Number.isFinite(contrast) ? contrast : 1));
  const offset = range.low;
  for (let i = 0; i < gray.length; i++) {
    let v = ((gray[i] - offset) * 255) / denom;
    if (k !== 1) v = (v - 128) * k + 128;
    out[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
  return out;
}

function otsuInfo(gray: GrayscaleData): { threshold: number; inkDark: boolean; inkCount: number } {
  const hist = new Uint32Array(256);
  let total = 0;
  let sumAll = 0;
  for (let i = 0; i < gray.length; i++) {
    const v = gray[i];
    hist[v]++;
    total++;
    sumAll += v;
  }
  if (total === 0) return { threshold: 127, inkDark: false, inkCount: 0 };
  let wB = 0;
  let sumB = 0;
  let bestVar = -1;
  let threshold = 127;
  for (let t = 0; t < 255; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > bestVar) { bestVar = between; threshold = t; }
  }
  let dark = 0;
  for (let v = 0; v <= threshold; v++) dark += hist[v];
  const inkDark = dark <= total - dark;
  return { threshold, inkDark, inkCount: inkDark ? dark : total - dark };
}

/**
 * 投影轮廓法估计纠偏角（度）。返回的是应顺时针施加到图像上的角度；
 * 文本向右上方倾斜时返回负角（逆时针转回来）。
 *
 * 对所有墨迹像素做蓄水池均匀抽样（最多 20 万点），而不是按 x/y 网格跳采：
 * 网格采样会与点阵笔画周期发生混叠，对 8° 倾斜的真实文字照片反而误判为 0°。
 * 同时要求最优点相对 0° 至少有 9% 的投影集中度提升，避免在低对比度/阴影噪声图上
 * 把偶然的小波动误当成倾斜（曾把正常程序单误转 10°）。
 */
export function estimateSkewAngle(gray: GrayscaleData, width: number, height: number, maxAngle = 8): number {
  if (width < 8 || height < 8 || gray.length < width * height) return 0;
  const limit = Math.min(12, Math.max(0, maxAngle));
  if (limit <= 0) return 0;
  const { threshold, inkDark, inkCount } = otsuInfo(gray);
  const total = width * height;
  if (inkCount < 40 || inkCount > total * 0.72) return 0;
  const maxSamples = 200000;
  const cap = Math.min(inkCount, maxSamples);
  const xs = new Int32Array(cap);
  const ys = new Int32Array(cap);
  const cx = width / 2;
  const cy = height / 2;
  let seen = 0;
  let rng = 0x9e3779b9 >>> 0;
  const nextRandom = () => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return rng / 4294967296;
  };
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const v = gray[row + x];
      const isInk = inkDark ? v <= threshold : v > threshold;
      if (!isInk) continue;
      if (seen < cap) {
        xs[seen] = x - cx;
        ys[seen] = y - cy;
      } else {
        const picked = Math.floor(nextRandom() * (seen + 1));
        if (picked < cap) {
          xs[picked] = x - cx;
          ys[picked] = y - cy;
        }
      }
      seen++;
    }
  }
  const n = Math.min(seen, cap);
  if (n < 40) return 0;
  const range = Math.ceil(Math.sqrt(cx * cx + cy * cy)) + 2;
  const bins = new Int32Array(range * 2 + 3);
  const offset = range + 1;
  const scoreAt = (angleDeg: number): number => {
    bins.fill(0);
    const rad = (angleDeg * Math.PI) / 180;
    const sin = Math.sin(rad);
    const cos = Math.cos(rad);
    for (let k = 0; k < n; k++) {
      const row = Math.round(sin * xs[k] + cos * ys[k]) + offset;
      if (row >= 0 && row < bins.length) bins[row]++;
    }
    let score = 0;
    for (let k = 0; k < bins.length; k++) score += bins[k] * bins[k];
    return score;
  };
  const zeroScore = scoreAt(0);
  let bestAngle = 0;
  let bestScore = zeroScore;
  for (let a = -limit; a <= limit + 1e-9; a += 1) {
    if (a === 0) continue;
    const s = scoreAt(a);
    if (s > bestScore) { bestScore = s; bestAngle = a; }
  }
  const coarse = bestAngle;
  for (let a = coarse - 0.8; a <= coarse + 0.8 + 1e-9; a += 0.2) {
    if (Math.abs(a) > limit || Math.abs(a) < 1e-9) continue;
    const s = scoreAt(a);
    if (s > bestScore) { bestScore = s; bestAngle = a; }
  }
  // 无倾斜/低对比度时避免抖动和把阴影噪声误判为大幅倾斜。
  if (Math.abs(bestAngle) < 0.18) return 0;
  if (bestScore < zeroScore * 1.09) return 0;
  return Math.round(bestAngle * 100) / 100;
}

/** 灰度中位数：用于判断深色背景（自动反相）与旋转填充色。 */
export function grayMedian(gray: GrayscaleData): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  let acc = 0;
  const target = gray.length / 2;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= target) return v;
  }
  return 0;
}

/**
 * Sauvola 自适应二值化（积分图，O(N)）。输出 0=文字，255=背景。
 * 假定输入已是深色文字/浅色背景（必要时先反相）。
 */
export function sauvolaBinarize(
  gray: GrayscaleData,
  width: number,
  height: number,
  k = 0.2,
  radius?: number,
): Uint8ClampedArray {
  const w = width;
  const h = height;
  const out = new Uint8ClampedArray(w * h);
  if (w <= 0 || h <= 0) return out;
  const r = Math.max(2, Math.min(64, Math.round(radius ?? Math.min(28, Math.max(10, Math.min(w, h) / 48)))));
  const iw = w + 1;
  const ih = h + 1;
  // 积分图：[x,y] 对应左上角 (0,0) 到 (x-1,y-1) 的和。
  const sum = new Uint32Array(iw * ih);
  const sumSq = new Float64Array(iw * ih);
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    let rowSq = 0;
    const srcRow = y * w;
    const prevRow = y * iw;
    const curRow = (y + 1) * iw;
    for (let x = 0; x < w; x++) {
      const v = gray[srcRow + x];
      rowSum += v;
      rowSq += v * v;
      sum[curRow + x + 1] = sum[prevRow + x + 1] + rowSum;
      sumSq[curRow + x + 1] = sumSq[prevRow + x + 1] + rowSq;
    }
  }
  const kk = Math.min(1, Math.max(0, k));
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h, y + r + 1);
    const aRow = y0 * iw;
    const bRow = y1 * iw;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w, x + r + 1);
      const area = (x1 - x0) * (y1 - y0);
      const s = sum[bRow + x1] - sum[aRow + x1] - sum[bRow + x0] + sum[aRow + x0];
      const sq = sumSq[bRow + x1] - sumSq[aRow + x1] - sumSq[bRow + x0] + sumSq[aRow + x0];
      const mean = s / area;
      const variance = Math.max(0, sq / area - mean * mean);
      const std = Math.sqrt(variance);
      const threshold = mean * (1 + kk * (std / 128 - 1));
      out[y * w + x] = gray[y * w + x] > threshold ? 255 : 0;
    }
  }
  return out;
}

function isCanvasSource(source: ImageSource): source is HTMLCanvasElement {
  return typeof source === 'object' && source !== null && 'getContext' in source && 'width' in source && 'height' in source;
}

function isImageElement(source: ImageSource): source is HTMLImageElement {
  return typeof source === 'object' && source !== null && 'naturalWidth' in source && 'src' in source;
}

function isBlobSource(source: ImageSource): source is Blob {
  return typeof Blob !== 'undefined' && source instanceof Blob;
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(width));
  c.height = Math.max(1, Math.round(height));
  return c;
}

function get2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('当前浏览器不支持 Canvas 2D，无法处理图片。');
  return ctx;
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码失败，请更换 JPG/PNG/WebP 图片重试。'));
    img.src = url;
  });
}

interface DecodedSource {
  image: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

async function decodeSource(source: ImageSource): Promise<DecodedSource> {
  if (isCanvasSource(source)) {
    if (source.width <= 0 || source.height <= 0) throw new Error('图片尺寸无效。');
    return { image: source, width: source.width, height: source.height, cleanup: () => {} };
  }
  if (isImageElement(source)) {
    if ((!source.complete || !source.naturalWidth) && typeof source.decode === 'function') {
      try { await source.decode(); } catch { /* 继续尝试读取已有尺寸 */ }
    }
    const w = source.naturalWidth || source.width;
    const h = source.naturalHeight || source.height;
    if (!w || !h) throw new Error('图片尚未加载完成。');
    return { image: source, width: w, height: h, cleanup: () => {} };
  }
  if (isBlobSource(source)) {
    if (typeof createImageBitmap === 'function') {
      try {
        const bmp = await createImageBitmap(source, { imageOrientation: 'from-image' });
        return { image: bmp, width: bmp.width, height: bmp.height, cleanup: () => bmp.close?.() };
      } catch {
        try {
          const bmp = await createImageBitmap(source);
          return { image: bmp, width: bmp.width, height: bmp.height, cleanup: () => bmp.close?.() };
        } catch { /* fallback to <img> */ }
      }
    }
    const url = URL.createObjectURL(source);
    try {
      const img = await loadImageElement(url);
      return { image: img, width: img.naturalWidth, height: img.naturalHeight, cleanup: () => URL.revokeObjectURL(url) };
    } catch (err) {
      URL.revokeObjectURL(url);
      throw err;
    }
  }
  throw new Error('不支持的图片类型，请选择 JPG、PNG 或 WebP 照片。');
}

function sampleBorderColor(canvas: HTMLCanvasElement): string {
  const ctx = get2d(canvas);
  const w = canvas.width;
  const h = canvas.height;
  const step = Math.max(1, Math.floor(Math.min(w, h) / 48));
  const samples: Array<[number, number, number]> = [];
  const sampleAt = (x: number, y: number) => {
    const d = ctx.getImageData(x, y, 1, 1).data;
    samples.push([d[0], d[1], d[2]]);
  };
  for (let x = 0; x < w; x += step) { sampleAt(x, 0); sampleAt(x, h - 1); }
  for (let y = 0; y < h; y += step) { sampleAt(0, y); sampleAt(w - 1, y); }
  if (!samples.length) return '#ffffff';
  const median = (idx: 0 | 1 | 2) => samples.map((s) => s[idx]).sort((a, b) => a - b)[Math.floor(samples.length / 2)];
  return `rgb(${median(0)}, ${median(1)}, ${median(2)})`;
}

/** 顺时针旋转画布（度），扩展画布以容纳全部内容；背景色默认取边框主色。 */
export function rotateRaster(source: HTMLCanvasElement, degrees: number, background?: string): HTMLCanvasElement {
  const angle = ((degrees % 360) + 360) % 360;
  if (Math.abs(angle) < 0.001) return source;
  const w = source.width;
  const h = source.height;
  let outW: number;
  let outH: number;
  if (Math.abs(angle - 90) < 0.001 || Math.abs(angle - 270) < 0.001) {
    outW = h; outH = w;
  } else if (Math.abs(angle - 180) < 0.001) {
    outW = w; outH = h;
  } else {
    const rad = (angle * Math.PI) / 180;
    outW = Math.ceil(Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad)));
    outH = Math.ceil(Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad)));
  }
  const out = createCanvas(outW, outH);
  const ctx = get2d(out);
  const bg = background ?? sampleBorderColor(source);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (Math.abs(angle - 90) < 0.001) {
    ctx.translate(outW, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(source, 0, 0);
  } else if (Math.abs(angle - 180) < 0.001) {
    ctx.translate(outW, outH);
    ctx.rotate(Math.PI);
    ctx.drawImage(source, 0, 0);
  } else if (Math.abs(angle - 270) < 0.001) {
    ctx.translate(0, outH);
    ctx.rotate((Math.PI * 3) / 2);
    ctx.drawImage(source, 0, 0);
  } else {
    ctx.translate(outW / 2, outH / 2);
    ctx.rotate((angle * Math.PI) / 180);
    ctx.drawImage(source, -w / 2, -h / 2);
  }
  return out;
}

function downscaleCanvas(source: HTMLCanvasElement, maxDimension: number): HTMLCanvasElement {
  const maxSide = Math.max(source.width, source.height);
  if (maxSide <= maxDimension) return source;
  const scale = maxDimension / maxSide;
  const out = createCanvas(Math.max(1, Math.round(source.width * scale)), Math.max(1, Math.round(source.height * scale)));
  const ctx = get2d(out);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(source, 0, 0, out.width, out.height);
  return out;
}

function readGrayscale(canvas: HTMLCanvasElement): Uint8ClampedArray {
  const ctx = get2d(canvas);
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const gray = new Uint8ClampedArray(canvas.width * canvas.height);
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    gray[j] = luminance(data[i], data[i + 1], data[i + 2]);
  }
  return gray;
}

function grayscaleCanvas(gray: GrayscaleData, width: number, height: number): HTMLCanvasElement {
  const canvas = createCanvas(width, height);
  const ctx = get2d(canvas);
  const image = ctx.createImageData(width, height);
  const out = image.data;
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
    const v = gray[i];
    out[j] = v; out[j + 1] = v; out[j + 2] = v; out[j + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

function grayBorderMedian(gray: GrayscaleData, width: number, height: number): number {
  const values: number[] = [];
  const stepX = Math.max(1, Math.floor(width / 80));
  const stepY = Math.max(1, Math.floor(height / 80));
  for (let x = 0; x < width; x += stepX) { values.push(gray[x], gray[(height - 1) * width + x]); }
  for (let y = 0; y < height; y += stepY) { values.push(gray[y * width], gray[y * width + width - 1]); }
  if (!values.length) return 255;
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)];
}

function rotateGray(gray: GrayscaleData, width: number, height: number, degrees: number, bgGray: number): { gray: Uint8ClampedArray; width: number; height: number } {
  // 先做一次对比度归一（已处理过），旋转时用纯灰背景避免色边。
  const src = grayscaleCanvas(gray, width, height);
  const rotated = rotateRaster(src, degrees, `rgb(${bgGray}, ${bgGray}, ${bgGray})`);
  return { gray: readGrayscale(rotated), width: rotated.width, height: rotated.height };
}

/** 将 Blob/图片/画布解码到受最大边限制的彩色画布（保留 EXIF 方向）。 */
export async function loadImageToCanvas(source: ImageSource, maxDimension = DEFAULT_MAX_DIMENSION): Promise<{ canvas: HTMLCanvasElement; sourceWidth: number; sourceHeight: number; scale: number }> {
  if (typeof document === 'undefined') throw new Error('图片解码需要在浏览器环境运行。');
  if (!Number.isFinite(maxDimension) || maxDimension < 64) throw new Error('maxDimension 太小。');
  const decoded = await decodeSource(source);
  try {
    const srcW = decoded.width;
    const srcH = decoded.height;
    const maxSide = Math.max(srcW, srcH);
    // 长边已 ≥1500px 的程序单保持原分辨率（只做超大图降采样）：二次放大反而会引入
    // 伪影，实测 1260×1700 的示例放大到 2200 会把圆弧行读成多出的 “I1I0.”。
    // 长边 <1500px 的小图/低清截图才放大到 maxDimension（最多 2 倍），提高 x-height。
    let scale = Math.min(1, maxDimension / maxSide);
    if (maxSide < 1500) scale = Math.min(2, maxDimension / maxSide);
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));
    const canvas = createCanvas(targetW, targetH);
    const ctx = get2d(canvas);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(decoded.image, 0, 0, targetW, targetH);
    return { canvas, sourceWidth: srcW, sourceHeight: srcH, scale: targetW / srcW };
  } finally {
    decoded.cleanup();
  }
}

/**
 * 图像增强主流程。输入可以是 File/Blob、已加载的 <img> 或 canvas。
 * 返回值中的 canvas 可直接交给 Tesseract；meta 用于界面显示与复跑。
 */
export async function prepareImage(source: ImageSource, options: PrepareOptions = {}): Promise<PreparedImage> {
  if (typeof document === 'undefined') throw new Error('图像预处理需要在浏览器环境运行。');
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const maxDimension = options.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const report = options.onProgress ?? (() => {});
  const total = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started;

  report(4, '解码图片…');
  const loaded = await loadImageToCanvas(source, maxDimension);
  let working = loaded.canvas;
  const manualRotate = (((Number(options.rotate) || 0) % 360) + 360) % 360;
  if (Math.abs(manualRotate) > 0.01) {
    report(16, '旋转图片…');
    working = downscaleCanvas(rotateRaster(working, manualRotate), maxDimension);
  }

  report(24, '增强对比度…');
  let gray: Uint8ClampedArray = readGrayscale(working);
  const range = computeStretchRange(gray);
  const contrast = Math.min(3, Math.max(1, Number(options.contrast) || 1));
  gray = applyContrastStretch(gray, range, contrast);
  let width = working.width;
  let height = working.height;
  let appliedDeskew = 0;

  if (options.deskew !== false) {
    report(38, '检测文字倾斜…');
    const angle = estimateSkewAngle(gray, width, height, 10);
    if (Math.abs(angle) >= 0.2) {
      report(48, '自动校正透视倾斜…');
      const bg = grayBorderMedian(gray, width, height);
      const rotated = rotateGray(gray, width, height, angle, bg);
      if (Math.max(rotated.width, rotated.height) > maxDimension) {
        const canvas = downscaleCanvas(grayscaleCanvas(rotated.gray, rotated.width, rotated.height), maxDimension);
        gray = readGrayscale(canvas);
        width = canvas.width;
        height = canvas.height;
      } else {
        gray = rotated.gray;
        width = rotated.width;
        height = rotated.height;
      }
      appliedDeskew = angle;
    }
  }

  report(58, '处理文字与背景…');
  let invert: boolean;
  if (typeof options.invert === 'boolean') {
    invert = options.invert;
  } else {
    // 深色背景（深色模式截图/夜间拍照）自动反相，让 Tesseract 看到浅底深字。
    invert = grayMedian(gray) < 110;
  }
  if (invert) {
    for (let i = 0; i < gray.length; i++) gray[i] = 255 - gray[i];
  }

  let outGray: GrayscaleData = gray;
  if (options.threshold === true) {
    report(66, '自适应二值化…');
    outGray = sauvolaBinarize(gray, width, height, 0.2);
  }

  report(80, '生成增强图像…');
  const canvas = createCanvas(width, height);
  const ctx = get2d(canvas);
  const image = ctx.createImageData(width, height);
  const data = image.data;
  for (let i = 0, j = 0; i < width * height; i++, j += 4) {
    const v = outGray[i];
    data[j] = v; data[j + 1] = v; data[j + 2] = v; data[j + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);

  const meta: PreprocessMeta = {
    sourceWidth: loaded.sourceWidth,
    sourceHeight: loaded.sourceHeight,
    width,
    height,
    scale: loaded.scale,
    rotate: manualRotate,
    deskewAngle: appliedDeskew,
    invert,
    threshold: options.threshold === true,
    contrast,
    elapsedMs: total(),
  };
  return { canvas, meta };
}

export { luminance as __luminance };
