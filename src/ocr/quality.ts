/**
 * OCR 结果质量评估（纯函数，供增强引擎调度与单元测试使用）。
 */
import type { OcrResult } from './types';

/** 估算清洗后结果的相对质量：更看重可执行代码行、置信度和内容完整度，压低噪声/注释权重。 */
export function scoreOcrResult(result: OcrResult): number {
  let score = 0;
  for (const line of result.lines) {
    const code = line.code.trim();
    if (!code) { score -= 1.5; continue; }
    const compact = code.replace(/\s+/g, '');
    const conf = Math.max(0, Math.min(100, Number.isFinite(line.confidence) ? line.confidence : 60));
    if (compact === '%') { score += 0.3; continue; }
    if (/^\(.*\)$/.test(compact)) { score += 0.25 + (conf / 100) * 0.25; continue; }
    const weight = 1 + Math.min(2.5, compact.length / 14);
    score += (0.35 + (conf / 100) * 0.85) * weight;
  }
  score -= Math.min(10, result.removedChars * 0.03);
  return score;
}

/** 判断 Tesseract 结果是否值得启动增强引擎复核（干净样例通常 77% 且无残缺，不会触发）。 */
export function shouldTryPaddle(result: OcrResult): boolean {
  const code = result.code.trim();
  if (!code) return true;
  if (result.confidence < 70) return true;
  const total = result.lines.length;
  const valid = result.lines.filter((line) => line.code.trim().length > 0).length;
  if (valid === 0) return true;
  if (total > 0 && total - valid >= 1 && (total - valid) / total >= 0.12) return true;
  const compactLen = code.replace(/\s+/g, '').length;
  if (result.removedChars >= 12 && result.removedChars > compactLen * 0.25) return true;
  return false;
}
