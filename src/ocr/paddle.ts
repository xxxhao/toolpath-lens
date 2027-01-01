/**
 * 本地 PaddleOCR（PP-OCR）增强引擎：用于点阵屏幕/机床画面等 Tesseract 识别率低的照片。
 * 通过 ppu-paddle-ocr/web + onnxruntime-web(WASM) 在浏览器/WebView 内运行，
 * 模型与运行时全部从本站 /ocr/ppu/ 读取，图片和识别结果不会离开设备。
 */
import { convertOcrText, type RawOcrLine } from './clean';
import { rotateRaster, type ImageSource } from './preprocess';
import { findBoxColumnBoundaries, findImageColumnGutters } from './layout';
import type { OcrProgress, OcrResult } from './types';

export type PaddleModelKey = 'v5-en' | 'v6-tiny';

export interface PaddleLineBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PaddleLineItem {
  text?: string;
  confidence?: number;
  box?: PaddleLineBox;
}

interface PaddleGroupedResult {
  text?: string;
  lines?: PaddleLineItem[][];
  confidence?: number;
}

interface PaddleServiceLike {
  initialize(): Promise<void>;
  recognize(image: HTMLCanvasElement, options?: Record<string, unknown>): Promise<PaddleGroupedResult>;
}

export interface PaddleRecognizeOptions {
  signal?: AbortSignal;
  onProgress?: (progress: OcrProgress) => void;
  /** 手动旋转角（度，顺时针），对应界面上的旋转 90°。 */
  rotate?: number;
  /** Tesseract 预处理已检测到的顺时针纠偏角；角度较小时不再重复旋转，避免引入模糊。 */
  deskewAngle?: number;
  /** 调试/测试时强制某个模型。 */
  forceModel?: PaddleModelKey;
}

export interface PaddleRecognitionResult {
  result: OcrResult;
  enhancedDataUrl: string;
  model: PaddleModelKey;
  medianLuma: number;
}

const MAX_SIDE = 1800;

const MODEL_FILES: Record<PaddleModelKey, { detection: string; recognition: string; charactersDictionary: string }> = {
  'v5-en': {
    detection: 'v5-en/PP-OCRv5_mobile_det_infer.ort',
    recognition: 'v5-en/en_PP-OCRv5_mobile_rec_infer.ort',
    charactersDictionary: 'v5-en/ppocrv5_en_dict.txt',
  },
  'v6-tiny': {
    detection: 'v6-tiny/PP-OCRv6_tiny_det.ort',
    recognition: 'v6-tiny/PP-OCRv6_tiny_rec.ort',
    charactersDictionary: 'v6-tiny/ppocrv6_tiny_dict.txt',
  },
};

interface RuntimeModule {
  PaddleOcrService: new (options: Record<string, unknown>) => PaddleServiceLike;
}

let runtimePromise: Promise<RuntimeModule> | null = null;
const servicePromises = new Map<PaddleModelKey, Promise<PaddleServiceLike>>();

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function abortError(): Error {
  if (typeof DOMException !== 'undefined') return new DOMException('识别已取消', 'AbortError');
  const err = new Error('识别已取消');
  err.name = 'AbortError';
  return err;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

function assetBase(): string {
  const base = ((import.meta.env.BASE_URL as string | undefined) || './');
  const normalized = base.endsWith('/') ? base : base + '/';
  return new URL(normalized, document.baseURI).href;
}

function assetUrl(path: string): string {
  return new URL('ocr/ppu/' + path.replace(/^\/+/, ''), assetBase()).href;
}

async function loadRuntime(): Promise<RuntimeModule> {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      const [ort, paddle] = await Promise.all([import('onnxruntime-web'), import('ppu-paddle-ocr/web')]);
      // WASM-only build; assets are self-hosted in /ocr/ppu/ort/ for offline PWA/APK use.
      ort.env.wasm.wasmPaths = assetUrl('ort/');
      ort.env.wasm.numThreads = 1;
      ort.env.logLevel = 'error';
      return { PaddleOcrService: paddle.PaddleOcrService as unknown as RuntimeModule['PaddleOcrService'] };
    })().catch((error) => {
      runtimePromise = null;
      throw error;
    });
  }
  return runtimePromise;
}

async function getService(model: PaddleModelKey): Promise<PaddleServiceLike> {
  let pending = servicePromises.get(model);
  if (!pending) {
    pending = (async () => {
      const { PaddleOcrService } = await loadRuntime();
      const files = MODEL_FILES[model];
      const service = new PaddleOcrService({
        model: {
          detection: assetUrl(files.detection),
          recognition: assetUrl(files.recognition),
          charactersDictionary: assetUrl(files.charactersDictionary),
        },
        session: { executionProviders: ['wasm'], graphOptimizationLevel: 'all' },
        recognition: { strategy: 'per-line', mainThreadYieldMs: 10 },
      });
      await service.initialize();
      return service;
    })();
    servicePromises.set(model, pending);
    pending.catch(() => {
      if (servicePromises.get(model) === pending) servicePromises.delete(model);
    });
  }
  return pending;
}

interface DecodedSource {
  image: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码失败'));
    img.src = url;
  });
}

async function decodeSource(source: ImageSource): Promise<DecodedSource> {
  if (typeof HTMLCanvasElement !== 'undefined' && source instanceof HTMLCanvasElement) {
    return { image: source, width: source.width, height: source.height, cleanup: () => {} };
  }
  if (typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement) {
    if ((!source.complete || !source.naturalWidth) && typeof source.decode === 'function') {
      try { await source.decode(); } catch { /* ignore */ }
    }
    const width = source.naturalWidth || source.width;
    const height = source.naturalHeight || source.height;
    if (!width || !height) throw new Error('图片尚未加载完成。');
    return { image: source, width, height, cleanup: () => {} };
  }
  if (typeof Blob !== 'undefined' && source instanceof Blob) {
    if (typeof createImageBitmap === 'function') {
      try {
        const bmp = await createImageBitmap(source, { imageOrientation: 'from-image' });
        return { image: bmp, width: bmp.width, height: bmp.height, cleanup: () => bmp.close?.() };
      } catch { /* fallback to <img> */ }
      try {
        const bmp = await createImageBitmap(source);
        return { image: bmp, width: bmp.width, height: bmp.height, cleanup: () => bmp.close?.() };
      } catch { /* fallback to <img> */ }
    }
    const url = URL.createObjectURL(source);
    try {
      const img = await loadImageElement(url);
      return { image: img, width: img.naturalWidth, height: img.naturalHeight, cleanup: () => URL.revokeObjectURL(url) };
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
  }
  throw new Error('不支持的图片类型，无法使用屏幕增强识别。');
}

async function decodeToCanvas(source: ImageSource, maxSide: number): Promise<HTMLCanvasElement> {
  const decoded = await decodeSource(source);
  try {
    const scale = Math.min(1, maxSide / Math.max(decoded.width, decoded.height));
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('当前浏览器不支持 Canvas 2D，无法运行增强识别。');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(decoded.image, 0, 0, width, height);
    return canvas;
  } finally {
    decoded.cleanup();
  }
}

function toGrayscaleAutocontrast(source: HTMLCanvasElement): { canvas: HTMLCanvasElement; medianLuma: number } {
  const width = source.width;
  const height = source.height;
  const srcCtx = source.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) throw new Error('当前浏览器不支持 Canvas 2D，无法运行增强识别。');
  const image = srcCtx.getImageData(0, 0, width, height);
  const data = image.data;
  const total = width * height;
  const lum = new Uint8Array(total);
  const hist = new Uint32Array(256);
  let min = 255;
  let max = 0;
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    const g = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    lum[j] = g;
    hist[g]++;
    if (g < min) min = g;
    if (g > max) max = g;
  }
  let acc = 0;
  let median = 0;
  const half = total / 2;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= half) { median = v; break; }
  }
  const range = max - min;
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    let g = lum[j];
    if (range >= 8) g = Math.round(((g - min) * 255) / range);
    if (g < 0) g = 0;
    else if (255 < g) g = 255;
    data[i] = g;
    data[i + 1] = g;
    data[i + 2] = g;
    data[i + 3] = 255;
  }
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  out.getContext('2d', { willReadFrequently: true })?.putImageData(image, 0, 0);
  return { canvas: out, medianLuma: median };
}

function validBox(box: PaddleLineBox | undefined): box is PaddleLineBox {
  return !!box && Number.isFinite(box.x) && Number.isFinite(box.y) && Number.isFinite(box.width) && Number.isFinite(box.height) && box.height > 0;
}

type CleanPaddleItem = PaddleLineItem & { text: string };

interface BoxRow {
  items: CleanPaddleItem[];
  top: number;
  bottom: number;
  minH: number;
  center: number;
  heights: number[];
  boxed: boolean;
}

function rowMedianHeight(row: BoxRow): number {
  if (!row.heights.length) return Math.max(1, row.minH);
  const sorted = row.heights.slice().sort((a, b) => a - b);
  // 取上中位数：2 个框 [正常行高, 小标点] 时仍保留正常行高，避免中位数被小框拉低。
  return Math.max(1, sorted[Math.floor(sorted.length / 2)]);
}

function clusterBoxItems(items: CleanPaddleItem[]): BoxRow[] {
  const rows: BoxRow[] = [];
  const boxedSorted = items.slice().sort((a, b) => (a.box!.y - b.box!.y));
  for (const item of boxedSorted) {
    const box = item.box!;
    const top = box.y;
    const bottom = box.y + box.height;
    const cy = (top + bottom) / 2;
    const h = Math.max(1, box.height);
    let best: { row: BoxRow; ratio: number } | null = null;
    for (const row of rows) {
      if (!row.boxed) continue;
      const overlap = Math.max(0, Math.min(bottom, row.bottom) - Math.max(top, row.top));
      if (overlap <= 0) continue;
      // 分母用行内“中位高度”，不能使用会被标点/小碎片拉低的 minH：
      // 否则行高下限变小后，上下相邻但仅轻微重叠的行会被逐级串并成巨型行。
      const ratio = overlap / Math.min(h, rowMedianHeight(row));
      if (ratio >= 0.65 && (!best || ratio > best.ratio)) best = { row, ratio };
    }
    if (best) {
      const row = best.row;
      row.items.push(item);
      row.top = Math.min(row.top, top);
      row.bottom = Math.max(row.bottom, bottom);
      row.minH = Math.min(row.minH, h);
      row.heights.push(h);
      // 用行内平均中心；比使用不断扩张的 top/bottom 更稳定。
      row.center += (cy - row.center) / row.items.length;
    } else {
      rows.push({ items: [item], top, bottom, minH: h, center: cy, heights: [h], boxed: true });
    }
  }
  rows.sort((a, b) => a.center - b.center);
  return rows;
}

function rowsToRawLines(rows: BoxRow[]): RawOcrLine[] {
  return rows.map((row) => {
    const ordered = row.boxed
      ? row.items.slice().sort((a, b) => ((a.box?.x ?? 0) - (b.box?.x ?? 0)))
      : row.items;
    let text = '';
    for (const item of ordered) {
      const piece = item.text.trim();
      if (!piece) continue;
      if (!text) text = piece;
      else if (/^[.,;:)\]}]/.test(piece)) text += piece;
      else if (/[(\[]$/.test(text)) text += piece;
      else text += ' ' + piece;
    }
    const confs = ordered.map((item) => item.confidence).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const confidence = confs.length ? Math.round((confs.reduce((a, b) => a + b, 0) / confs.length) * 100) : undefined;
    return { text, confidence };
  });
}

/**
 * 将 PP-OCR 返回的文本框按视觉行重新合并（ppu-paddle-ocr 的 per-line 在部分照片上会把
 * 同一行拆成多组，例如 G54 与 G00、弧线的 X/Y 段）。按纵向重叠比例聚类，再按 x 排序拼接。
 * 检测到纵向栏间空白时先按左→右分栏，每栏内部从上到下输出，再接成完整程序：
 * 左栏自上而下 → 右栏自上而下（双栏机床屏幕/程序单）。
 */
export function mergePaddleItemsToLines(items: PaddleLineItem[], imageWidth?: number, imageHeight?: number): RawOcrLine[] {
  const clean = items
    .filter((item) => item && typeof item.text === 'string')
    .map((item) => ({ ...item, text: item.text!.replace(/\s+/g, ' ').trim() } as CleanPaddleItem))
    .filter((item) => item.text.length > 0);
  if (clean.length === 0) return [];
  const boxed = clean.filter((item) => validBox(item.box));
  const unboxed = clean.filter((item) => !validBox(item.box));
  const lines: RawOcrLine[] = [];
  if (boxed.length > 0) {
    const boundaries = findBoxColumnBoundaries(boxed, imageWidth, imageHeight);
    if (boundaries.length === 0) {
      lines.push(...rowsToRawLines(clusterBoxItems(boxed)));
    } else {
      const columns: CleanPaddleItem[][] = boundaries.map(() => []);
      columns.push([]);
      for (const item of boxed) {
        const left = item.box!.x;
        let column = 0;
        while (column < boundaries.length && left >= boundaries[column]) column++;
        columns[column].push(item);
      }
      for (const columnItems of columns) {
        if (!columnItems.length) continue;
        lines.push(...rowsToRawLines(clusterBoxItems(columnItems)));
      }
    }
  }
  for (const item of unboxed) {
    const confidence = typeof item.confidence === 'number' ? Math.round(item.confidence * 100) : undefined;
    lines.push({ text: item.text, confidence });
  }
  return lines.filter((line) => line.text.trim().length > 0);
}

/**
 * 过滤照片中常见的界面/状态文字（标题栏、百分比、中文提示等），只保留可能属于程序的视觉行。
 * 不是用于判断 G 代码正确性，只是避免把屏幕 UI 噪声交给清洗器。
 */
export function filterProgramLines(lines: RawOcrLine[]): RawOcrLine[] {
  return lines
    .map((line) => ({ ...line, text: line.text.trim() }))
    .filter((line) => {
      const text = line.text;
      if (!text) return false;
      if (!/^[A-Za-z0-9%(/$]/.test(text)) return false;
      // 机床屏幕顶部的标题/倍率栏（EIA 标题、2 100x 100x W 等），不是程序行。
      if (/^(?:EIA\b|\d+\s+100[xX]\b.*100[xX]\b|W\s+100X\b)/i.test(text)) return false;
      if (/[\u3400-\u9fff]/.test(text) && !text.includes('(')) return false;
      const outsideComment = text.split('(')[0];
      if (outsideComment.includes('%')) {
        const trimmed = outsideComment.trim();
        const purePercent = /^%+[;:.,\s]*$/.test(trimmed);
        const okumaHeader = /^%?(?:[$S5])?[O0Q][0-9A-Z]{3,6}[.,]MIN%?$/i.test(trimmed);
        // 行内的 % 有时是 X 的误读（如 G01%-105.50）；只有真正的百分比 UI 才过滤。
        const percentAsAddress = /^[A-Z]/i.test(trimmed) && /%[+-]?(?:\d|\.\d)/.test(trimmed);
        if (!purePercent && !okumaHeader && !percentAsAddress) return false;
      }
      return true;
    });
}

function previewDataUrl(canvas: HTMLCanvasElement): string {
  try { return canvas.toDataURL('image/jpeg', 0.86); } catch { return ''; }
}

/** 判断图像是否存在明显的纵向栏间空白（用于即使 Tesseract 置信度尚可也触发分栏复核）。 */
export async function detectTwoColumnLayout(source: ImageSource): Promise<boolean> {
  try {
    const canvas = await decodeToCanvas(source, 1200);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const gray = new Uint8Array(canvas.width * canvas.height);
    for (let i = 0, j = 0; i < data.length; i += 4, j++) gray[j] = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    return findImageColumnGutters(gray, canvas.width, canvas.height).length > 0;
  } catch {
    return false;
  }
}

export async function recognizeWithPaddle(
  source: ImageSource,
  options: PaddleRecognizeOptions = {},
): Promise<PaddleRecognitionResult> {
  const started = now();
  const signal = options.signal;
  const emit = (progress: OcrProgress) => {
    if (signal?.aborted) return;
    try { options.onProgress?.({ ...progress, percent: Math.round(progress.percent) }); } catch { /* ignore */ }
  };
  throwIfAborted(signal);
  emit({ stage: 'loading', percent: 82, message: '正在加载屏幕文字增强引擎…' });

  let color = await decodeToCanvas(source, MAX_SIDE);
  throwIfAborted(signal);
  const manual = (((Number(options.rotate) || 0) % 360) + 360) % 360;
  if (manual > 0.01) color = rotateRaster(color, manual);
  const { canvas: gray, medianLuma } = toGrayscaleAutocontrast(color);
  let input = gray;
  const deskew = Number(options.deskewAngle) || 0;
  if (Math.abs(deskew) >= 2.5) input = rotateRaster(gray, deskew);

  // 深色/机床屏幕用英文专用 v5 模型（对点阵字体与 G 代码更准）；浅色印刷程序单用 v6 tiny。
  const model: PaddleModelKey = options.forceModel ?? (medianLuma < 110 ? 'v5-en' : 'v6-tiny');
  emit({
    stage: 'recognizing',
    percent: 86,
    message: model === 'v5-en' ? '正在用增强引擎识别屏幕文字…' : '正在用增强引擎识别程序文字…',
  });
  const service = await getService(model);
  throwIfAborted(signal);
  const raw = await service.recognize(input, {});
  throwIfAborted(signal);
  emit({ stage: 'cleaning', percent: 96, message: '正在合并与校对识别结果…' });
  const items = Array.isArray(raw.lines) ? raw.lines.flat() : [];
  const lines = filterProgramLines(mergePaddleItemsToLines(items, input.width, input.height));
  const rawText = lines.map((line) => line.text).join('\n');
  const result = convertOcrText(rawText, lines);
  result.elapsedMs = Math.round(now() - started);
  return { result, enhancedDataUrl: previewDataUrl(input), model, medianLuma };
}