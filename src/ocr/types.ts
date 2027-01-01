export type OcrStage = 'loading' | 'preprocess' | 'recognizing' | 'cleaning' | 'done' | 'error';

export interface OcrProgress {
  stage: OcrStage;
  /** 0..100 */
  percent: number;
  message: string;
}

export interface OcrLine {
  text: string;
  /** 清洗后的 G 代码行。 */
  code: string;
  /** 0..100 */
  confidence: number;
  bbox?: { x0: number; y0: number; x1: number; y1: number };
  corrections: number;
}

export interface OcrResult {
  /** Tesseract 原始文本，用于对照。 */
  rawText: string;
  /** 清洗后的 G 代码，可直接导入编辑器。 */
  code: string;
  /** 0..100；按行字符置信度估算。 */
  confidence: number;
  lines: OcrLine[];
  removedChars: number;
  corrections: number;
  warnings: string[];
  elapsedMs: number;
}

export interface ImageEnhanceOptions {
  /** 自动纠偏角度上限，默认 8 度；设为 0 关闭。 */
  deskew?: boolean;
  /** 是否做自适应二值化。 */
  threshold?: boolean;
  /** 反相（适配深色屏幕照片或显示异常）。 */
  invert?: boolean;
  /** 手动旋转角度（度）。 */
  rotate?: number;
  /** 手动对比度 1..3，默认自动拉伸。 */
  contrast?: number;
}

export interface OcrOptions extends ImageEnhanceOptions {
  onProgress?: (progress: OcrProgress) => void;
  /** 内置资源基路径，默认为 /ocr/ 。 */
  assetBase?: string;
}

