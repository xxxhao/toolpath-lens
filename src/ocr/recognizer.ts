/**
 * 浏览器本地 OCR：Tesseract.js v7（WASM）。
 * - 所有资源（worker/core/traineddata）只从本站 /ocr/ 加载，绝不访问 CDN 或 AI 接口。
 * - 单例 Worker + 串行队列；识别失败或取消时释放并在下次重建。
 * - 输入增强在 Canvas 上完成，最终返回清洗后的 G 代码与增强预览。
 */
import Tesseract from 'tesseract.js';
import { convertOcrText, OCR_WHITELIST, type RawOcrLine } from './clean';
import { prepareImage, type ImageSource, type PreprocessMeta } from './preprocess';
import type { OcrOptions, OcrProgress, OcrResult } from './types';

export interface RecognizeOptions extends OcrOptions {
  /** 取消排队或正在进行的识别；取消后 Worker 会被销毁并在下次重建。 */
  signal?: AbortSignal;
  /** 覆盖默认最大边 2200px。 */
  maxDimension?: number;
}

export interface RecognizeGcodeResult {
  result: OcrResult;
  /** 增强后用于预览/重识别的 data URL（JPEG 或 PNG），不产生网络请求。 */
  enhancedDataUrl: string;
  /** 增强参数与尺寸，便于调试和 UI 显示。 */
  meta: PreprocessMeta;
}

type TessWorker = Tesseract.Worker;

let workerPromise: Promise<TessWorker> | null = null;
let activeWorker: TessWorker | null = null;
let workerBase: string | null = null;
let progressSink: ((progress: OcrProgress) => void) | null = null;
let activeStage: 'loading' | 'recognizing' | 'cleaning' = 'loading';
let generation = 0;
let queueTail: Promise<unknown> = Promise.resolve();

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function createAbortError(): Error {
  if (typeof DOMException !== 'undefined') return new DOMException('识别已取消', 'AbortError');
  const err = new Error('识别已取消');
  err.name = 'AbortError';
  return err;
}

export function isAbortError(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { name?: string }).name === 'AbortError';
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw createAbortError();
}

/**
 * 解析 OCR 资源目录（绝对 URL，以 / 结尾）。
 * assetBase 既可以是应用基路径（/、/toolpath-lens/），也可以是 OCR 目录（/ocr/）。
 * 未指定时读取 Vite 的 import.meta.env.BASE_URL，自动兼容子路径部署。
 */
export function resolveOcrAssetDir(assetBase?: string): string {
  const viteBase = import.meta.env.BASE_URL as string | undefined;
  const configured = (assetBase ?? viteBase ?? '/').trim() || '/';
  let raw = configured.endsWith('/') ? configured : `${configured}/`;
  if (!/(^|\/)ocr\/$/i.test(raw)) raw = `${raw}ocr/`;
  const baseHref = typeof document !== 'undefined' && document.baseURI ? document.baseURI : 'http://localhost/';
  return new URL(raw, baseHref).href;
}

function mapWorkerLog(message: { status?: string; progress?: number }): OcrProgress | null {
  const status = String(message.status ?? '');
  const raw = clamp(Number(message.progress) || 0, 0, 1);
  if (/recognizing text/i.test(status)) {
    return { stage: 'recognizing', percent: 15 + raw * 80, message: '正在识别程序文字…' };
  }
  if (/loading image/i.test(status)) {
    return { stage: 'recognizing', percent: 15, message: '正在识别程序文字…' };
  }
  if (/loading tesseract core|initializing tesseract/i.test(status)) {
    return { stage: 'loading', percent: 8 + raw * 3, message: '正在加载本地识别引擎…' };
  }
  if (/loading language traineddata/i.test(status)) {
    return { stage: 'loading', percent: 11 + raw * 3, message: '正在加载本地语言模型…' };
  }
  if (/initializing api/i.test(status)) {
    return { stage: 'loading', percent: 14, message: '正在初始化识别引擎…' };
  }
  return null;
}

function workerLogger(message: { status?: string; progress?: number }): void {
  const sink = progressSink;
  if (!sink) return;
  const mapped = mapWorkerLog(message);
  if (!mapped) return;
  if (activeStage === 'cleaning') return;
  try { sink(mapped); } catch { /* 用户回调异常不应中断识别 */ }
}

async function createWorkerInstance(ocrDir: string): Promise<TessWorker> {
  const workerPath = `${ocrDir}worker.min.js`;
  const corePath = `${ocrDir}core`;
  const langPath = `${ocrDir}lang`;
  let worker: TessWorker | null = null;
  try {
    worker = await Tesseract.createWorker('eng', Tesseract.OEM.LSTM_ONLY, {
      workerPath,
      corePath,
      langPath,
      workerBlobURL: false,
      gzip: true,
      cacheMethod: 'write',
      logger: workerLogger,
      // 不把库内部异常抛到全局；Promise 会正常 reject，由调用方重建。
      errorHandler: (err: unknown) => {
        if (typeof console !== 'undefined') console.warn('[ocr] worker error', err);
      },
    });
    await worker.setParameters({
      tessedit_pageseg_mode: Tesseract.PSM.SINGLE_BLOCK,
      tessedit_char_whitelist: OCR_WHITELIST,
      preserve_interword_spaces: '1',
      load_system_dawg: '0',
      load_freq_dawg: '0',
      user_defined_dpi: '300',
    });
    return worker;
  } catch (error) {
    if (worker) { try { await worker.terminate(); } catch { /* ignore */ } }
    throw error;
  }
}

/** 丢弃当前 Worker 与 Promise；下一次识别将重新加载本地资源。 */
function invalidateWorker(): void {
  generation++;
  const old = activeWorker;
  activeWorker = null;
  workerPromise = null;
  workerBase = null;
  if (old) {
    // terminate 让正在进行中的 WASM 识别立即停止；旧任务 Promise 由 raceWithAbort 丢弃。
    try { void Promise.resolve(old.terminate()).catch(() => {}); } catch { /* ignore */ }
  }
}

function ensureWorker(ocrDir: string): Promise<TessWorker> {
  if (workerPromise && workerBase === ocrDir) return workerPromise;
  if (workerPromise || activeWorker) invalidateWorker();
  const gen = generation;
  workerBase = ocrDir;
  let p: Promise<TessWorker>;
  p = createWorkerInstance(ocrDir)
    .then((worker) => {
      if (gen !== generation) {
        try { void Promise.resolve(worker.terminate()).catch(() => {}); } catch { /* ignore */ }
        throw new Error('OCR 引擎已被重置');
      }
      activeWorker = worker;
      return worker;
    })
    .catch((error) => {
      if (gen === generation && workerPromise === p) {
        workerPromise = null;
        workerBase = null;
        activeWorker = null;
      }
      throw error;
    });
  workerPromise = p;
  return p;
}

/** 把 Tesseract 的 Page.blocks 拍平成行信息；失败时退回页面整段文本。 */
function extractLines(page: Tesseract.Page | null | undefined): RawOcrLine[] {
  const lines: RawOcrLine[] = [];
  const blocks = page?.blocks;
  if (Array.isArray(blocks)) {
    for (const block of blocks) {
      for (const paragraph of block.paragraphs ?? []) {
        for (const line of paragraph.lines ?? []) {
          const text = String(line.text ?? '').replace(/\s+$/g, '');
          if (!text.trim()) continue;
          const bbox = line.bbox ? { x0: line.bbox.x0, y0: line.bbox.y0, x1: line.bbox.x1, y1: line.bbox.y1 } : undefined;
          lines.push({ text, confidence: typeof line.confidence === 'number' ? line.confidence : undefined, bbox });
        }
      }
    }
  }
  return lines;
}

function makePreviewDataUrl(canvas: HTMLCanvasElement, threshold: boolean): string {
  if (threshold) {
    try { return canvas.toDataURL('image/png'); } catch { return ''; }
  }
  try { return canvas.toDataURL('image/jpeg', 0.86); } catch { return ''; }
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal, onAbort?: () => void): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    try { onAbort?.(); } catch { /* ignore */ }
    return Promise.reject(createAbortError());
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const handleAbort = () => {
      if (settled) return;
      settled = true;
      try { onAbort?.(); } catch { /* ignore */ }
      reject(createAbortError());
    };
    signal.addEventListener('abort', handleAbort, { once: true });
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', handleAbort);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', handleAbort);
        reject(error);
      },
    );
  });
}

function safeReport(callback: OcrOptions['onProgress'], progress: OcrProgress): void {
  if (!callback) return;
  try { callback({ ...progress, percent: Math.round(clamp(progress.percent, 0, 100)) }); } catch { /* ignore */ }
}

async function runRecognition(source: ImageSource, options: RecognizeOptions): Promise<RecognizeGcodeResult> {
  const started = now();
  const signal = options.signal;
  const emit = (progress: OcrProgress) => { if (!signal?.aborted) safeReport(options.onProgress, progress); };
  throwIfAborted(signal);
  const ocrDir = resolveOcrAssetDir(options.assetBase);
  // 取消可能发生在等待 Worker 初始化或正在 WASM 识别时：销毁 Worker，让下一次任务干净重建。
  const handleAbort = () => { invalidateWorker(); };
  signal?.addEventListener('abort', handleAbort, { once: true });
  let sinkInstalled = false;
  try {
    emit({ stage: 'preprocess', percent: 2, message: '正在读取并增强图片…' });
    const prepared = await prepareImage(source, {
      deskew: options.deskew,
      threshold: options.threshold,
      invert: options.invert,
      rotate: options.rotate,
      contrast: options.contrast,
      maxDimension: options.maxDimension,
      onProgress: (percent, message) => emit({ stage: 'preprocess', percent: 2 + percent * 0.07, message }),
    });
    throwIfAborted(signal);
    const enhancedDataUrl = makePreviewDataUrl(prepared.canvas, prepared.meta.threshold);

    activeStage = 'loading';
    progressSink = (progress) => { if (!signal?.aborted) safeReport(options.onProgress, progress); };
    sinkInstalled = true;
    emit({ stage: 'loading', percent: 8, message: '正在准备本地识别引擎…' });
    emit({ stage: 'loading', percent: 12, message: '正在加载本地 OCR 资源…' });

    let worker: TessWorker;
    try {
      worker = await raceWithAbort(ensureWorker(ocrDir), signal, invalidateWorker);
    } catch (error) {
      if (isAbortError(error) || signal?.aborted) throw createAbortError();
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `无法加载本地 OCR 资源（${ocrDir}）。请确认 public/ocr 下的 worker.min.js、core/、lang/eng.traineddata.gz 完整，且页面没有被离线缓存阻断。原始错误：${detail}`,
      );
    }
    throwIfAborted(signal);

    activeStage = 'recognizing';
    emit({ stage: 'recognizing', percent: 15, message: '正在识别程序文字…' });
    let page: Tesseract.Page;
    try {
      const recognized = await raceWithAbort(
        worker.recognize(prepared.canvas, {}, { text: true, blocks: true }),
        signal,
        invalidateWorker,
      );
      page = recognized.data;
    } catch (error) {
      if (isAbortError(error) || signal?.aborted) throw createAbortError();
      // 识别失败后主动释放，避免卡在损坏的 WASM 状态；下次调用会重建 Worker。
      invalidateWorker();
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`本地识别失败：${detail}`);
    }
    throwIfAborted(signal);

    activeStage = 'cleaning';
    emit({ stage: 'cleaning', percent: 96, message: '正在清洗与校正 G 代码…' });
    const lines = extractLines(page);
    const rawText = typeof page?.text === 'string' && page.text.length > 0
      ? page.text
      : lines.map((line) => line.text).join('\n');
    const result = convertOcrText(rawText, lines.length > 0 ? lines : undefined);
    result.elapsedMs = Math.round(now() - started);
    const validLines = result.code ? result.code.split('\n').length : 0;
    emit({
      stage: 'done',
      percent: 100,
      message: validLines > 0
        ? `识别完成：${validLines} 行，置信度 ${result.confidence}%`
        : '识别完成，但未发现可用的 G 代码',
    });
    return { result, enhancedDataUrl, meta: prepared.meta };
  } finally {
    signal?.removeEventListener('abort', handleAbort);
    if (sinkInstalled) progressSink = null;
    activeStage = 'loading';
  }
}

/**
 * 本地识别一张 G 代码图片。
 * 多个调用会串行排队，复用同一个 Worker；可通过 options.signal 取消。
 */
export function recognizeGcode(source: ImageSource, options: RecognizeOptions = {}): Promise<RecognizeGcodeResult> {
  const { signal } = options;
  if (signal?.aborted) return Promise.reject(createAbortError());
  const run = () => runRecognition(source, options);
  const job = queueTail.then(run, run);
  // 让队列无论在成功/失败/取消后都能继续处理后续任务。
  queueTail = job.then(() => undefined, () => undefined);
  if (!signal) return job;
  return new Promise<RecognizeGcodeResult>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      reject(createAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    job.then(
      (value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

/** 主动释放本地 OCR Worker（例如用户清空识别任务或页面卸载时）。 */
export async function disposeOcrWorker(): Promise<void> {
  const old = activeWorker;
  invalidateWorker();
  if (old) { try { await old.terminate(); } catch { /* ignore */ } }
}

/** 查询当前是否已有常驻 Worker（供调试/测试使用，不保证后续可用）。 */
export function isOcrWorkerReady(): boolean {
  return activeWorker !== null;
}

/** 解析结果行到 RawOcrLine 的辅助导出（供测试或自定义 UI 使用）。 */
export { extractLines as __extractTesseractLines };
