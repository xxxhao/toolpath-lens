/** 本地 OCR 公共 API。 */
export type {
  ImageEnhanceOptions,
  OcrLine,
  OcrOptions,
  OcrProgress,
  OcrResult,
  OcrStage,
} from './types';
export {
  cleanOcrLine,
  convertOcrText,
  OCR_WHITELIST,
} from './clean';
export type { RawOcrLine, CleanLineResult } from './clean';
export {
  applyContrastStretch,
  computeStretchRange,
  DEFAULT_MAX_DIMENSION,
  estimateSkewAngle,
  grayMedian,
  loadImageToCanvas,
  prepareImage,
  rotateRaster,
  sauvolaBinarize,
} from './preprocess';
export type {
  GrayscaleData,
  ImageSource,
  PreparedImage,
  PreprocessMeta,
  PrepareOptions,
  StretchRange,
} from './preprocess';
export {
  disposeOcrWorker,
  isAbortError,
  isOcrWorkerReady,
  recognizeGcode,
  resolveOcrAssetDir,
} from './recognizer';
export type { RecognizeGcodeResult, RecognizeOptions } from './recognizer';
export { filterProgramLines, mergePaddleItemsToLines, recognizeWithPaddle } from './paddle';
export type { PaddleModelKey, PaddleRecognitionResult, PaddleRecognizeOptions } from './paddle';
export { scoreOcrResult, shouldTryPaddle } from './quality';
export { recognizeGcodeSmart } from './smart';
export type { SmartRecognizeResult } from './smart';
export { findBoxColumnBoundaries, findImageColumnGutters } from './layout';
export type { BoxLike, ColumnGutter } from './layout';
export { detectTwoColumnLayout } from './paddle';
