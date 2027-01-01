import { describe, expect, it } from 'vitest';
import { convertOcrText } from '../../src/ocr/clean';
import { scoreOcrResult, shouldTryPaddle } from '../../src/ocr/quality';

describe('OCR 结果质量评估与增强触发', () => {
  it('高置信度且行完整的 Tesseract 结果不触发增强引擎', () => {
    const good = convertOcrText('', [
      { text: 'G90 G21 G17', confidence: 96 },
      { text: 'G00 X0. Y0.', confidence: 94 },
      { text: 'M30', confidence: 95 },
    ]);
    expect(good.code).toContain('G00 X0. Y0.');
    expect(shouldTryPaddle(good)).toBe(false);
  });

  it('低置信度、空结果或大量无效行触发增强引擎', () => {
    const low = convertOcrText('', [
      { text: 'G0 X', confidence: 25 },
      { text: 'M30', confidence: 35 },
    ]);
    expect(shouldTryPaddle(low)).toBe(true);
    const failed = convertOcrText('G01 12', [{ text: 'QUE', confidence: 90 }]);
    expect(shouldTryPaddle(failed)).toBe(true);
    const empty = convertOcrText('');
    expect(shouldTryPaddle(empty)).toBe(true);
  });

  it('质量评分更偏好代码行多且置信度高的结果', () => {
    const good = convertOcrText('', [
      { text: 'G90 G21 G17', confidence: 96 },
      { text: 'G00 X0. Y0.', confidence: 94 },
      { text: 'G01 X10. Y10. F200.', confidence: 92 },
      { text: 'M30', confidence: 95 },
    ]);
    const sparse = convertOcrText('', [{ text: 'M30', confidence: 95 }]);
    expect(scoreOcrResult(good)).toBeGreaterThan(scoreOcrResult(sparse));
  });
});
