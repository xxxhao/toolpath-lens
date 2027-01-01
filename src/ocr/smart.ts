/**
 * OCR 调度器：先用 Tesseract（普通程序单/印刷体稳定），当结果可信度偏低时，
 * 自动调用本地 PP-OCR 增强引擎（对机床屏幕、点阵字、阴影/小字照片更准），
 * 最后按行覆盖度与清洗置信度选择更好的结果。全程本机运行。
 */
import { isAbortError, recognizeGcode, type RecognizeGcodeResult, type RecognizeOptions } from './recognizer';
import { recognizeWithPaddle, type PaddleModelKey } from './paddle';
import { scoreOcrResult, shouldTryPaddle } from './quality';
import type { ImageSource } from './preprocess';

export interface SmartRecognizeResult extends RecognizeGcodeResult {
  engine: 'tesseract' | 'paddle';
  paddleModel?: PaddleModelKey;
  rescueAttempted?: boolean;
  tessConfidence?: number;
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

export async function recognizeGcodeSmart(
  source: ImageSource,
  options: RecognizeOptions = {},
): Promise<SmartRecognizeResult> {
  const originalProgress = options.onProgress;
  const report = (progress: Parameters<NonNullable<RecognizeOptions['onProgress']>>[0]) => {
    if (options.signal?.aborted) return;
    try { originalProgress?.(progress); } catch { /* ignore */ }
  };
  // 为可能的增强复核预留进度区间：Tesseract 进度最高显示到 80%，增强阶段走 82–96%。
  const tessOptions: RecognizeOptions = {
    ...options,
    onProgress: (progress) => {
      if (progress.stage === 'done') return;
      report({ ...progress, percent: Math.min(80, progress.percent) });
    },
  };
  const tesseract = await recognizeGcode(source, tessOptions);
  throwIfAborted(options.signal);
  const base: SmartRecognizeResult = {
    ...tesseract,
    engine: 'tesseract',
    tessConfidence: tesseract.result.confidence,
  };
  if (!shouldTryPaddle(tesseract.result)) return base;

  try {
    const paddle = await recognizeWithPaddle(source, {
      signal: options.signal,
      rotate: options.rotate,
      deskewAngle: tesseract.meta.deskewAngle,
      onProgress: report,
    });
    throwIfAborted(options.signal);
    const tScore = scoreOcrResult(tesseract.result);
    const pScore = scoreOcrResult(paddle.result);
    if (paddle.result.code.trim() && pScore > tScore) {
      return {
        result: paddle.result,
        enhancedDataUrl: paddle.enhancedDataUrl,
        meta: tesseract.meta,
        engine: 'paddle',
        paddleModel: paddle.model,
        rescueAttempted: true,
        tessConfidence: tesseract.result.confidence,
      };
    }
    return { ...base, rescueAttempted: true };
  } catch (error) {
    if (isAbortError(error) || options.signal?.aborted) throw error;
    if (typeof console !== 'undefined') console.warn('[ocr] 增强识别引擎不可用，保留 Tesseract 结果', error);
    return { ...base, rescueAttempted: true };
  }
}