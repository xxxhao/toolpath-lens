import { describe, expect, it } from 'vitest';
import { filterProgramLines, mergePaddleItemsToLines } from '../../src/ocr/paddle';

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

describe('mergePaddleItemsToLines', () => {
  it('把同一视觉行的多个 PP-OCR 框合并，并按 x 坐标拼接', () => {
    const lines = mergePaddleItemsToLines([
      { text: 'G54', confidence: 0.88, box: box(78, 295, 123, 48) },
      { text: 'G00 X0.Y0.Z50.', confidence: 0.88, box: box(211, 295, 551, 46) },
      { text: 'Y10. I0. J10.', confidence: 0.9, box: box(330, 642, 372, 65) },
      { text: 'G03', confidence: 0.9, box: box(93, 670, 101, 46) },
      { text: 'X90.', confidence: 0.9, box: box(196, 666, 130, 42) },
    ]);
    expect(lines).toHaveLength(2);
    expect(lines[0].text).toBe('G54 G00 X0.Y0.Z50.');
    expect(lines[0].confidence).toBe(88);
    expect(lines[1].text).toBe('G03 X90. Y10. I0. J10.');
  });

  it('上方标题行与首行程序只有部分纵向重叠时不合并', () => {
    const lines = mergePaddleItemsToLines([
      { text: '@1G9118 7T5 - NT18Q-010YHH(26.', confidence: 0.89, box: box(36, 0, 1074, 91) },
      { text: 'G01691X18.4F5000.', confidence: 0.89, box: box(8, 34, 671, 107) },
    ]);
    expect(lines.map((line) => line.text)).toEqual(['@1G9118 7T5 - NT18Q-010YHH(26.', 'G01691X18.4F5000.']);
  });

  it('忽略空文本并保留无坐标框的后备顺序', () => {
    const lines = mergePaddleItemsToLines([
      { text: '  ' }, { text: 'G00 X0.' }, { text: 'M30' },
    ]);
    expect(lines.map((line) => line.text)).toEqual(['G00 X0.', 'M30']);
  });
});

describe('filterProgramLines', () => {
  it('过滤标题/百分比/中文状态栏，保留程序行、注释和 Okuma 程序头', () => {
    const kept = filterProgramLines([
      { text: '@1G9118 7T5 - NT18Q-010YHH(26.' },
      { text: 'G01691X18.4F5000.' },
      { text: 'U 100%' },
      { text: '2号面刀具夹紧锥销补充润滑油' },
      { text: '%' },
      { text: '(2.25-3.55 PCD CAO XIDAO);' },
      { text: '$O0001.MIN%' },
      { text: '/G0 X0' },
    ]).map((line) => line.text);
    expect(kept).toEqual(['G01691X18.4F5000.', '%', '(2.25-3.55 PCD CAO XIDAO);', '$O0001.MIN%', '/G0 X0']);
  });
});
