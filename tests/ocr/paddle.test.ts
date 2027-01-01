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

  it('小标点框不会让上下相邻程序行逐级串并', () => {
    const lines = mergePaddleItemsToLines([
      { text: 'G01 X10.', confidence: 0.9, box: box(10, 100, 300, 30) },
      { text: ':', confidence: 0.8, box: box(320, 108, 6, 6) },
      { text: 'G02 Y20.', confidence: 0.9, box: box(10, 125, 300, 30) },
      { text: 'G03 X30.', confidence: 0.9, box: box(10, 150, 300, 30) },
    ], 800, 400);
    expect(lines.map((line) => line.text)).toEqual(['G01 X10.:', 'G02 Y20.', 'G03 X30.']);
  });

  it('上方标题行与首行程序只有部分纵向重叠时不合并', () => {
    const lines = mergePaddleItemsToLines([
      { text: '@1G9118 7T5 - NT18Q-010YHH(26.', confidence: 0.89, box: box(36, 0, 1074, 91) },
      { text: 'G01691X18.4F5000.', confidence: 0.89, box: box(8, 34, 671, 107) },
    ]);
    expect(lines.map((line) => line.text)).toEqual(['@1G9118 7T5 - NT18Q-010YHH(26.', 'G01691X18.4F5000.']);
  });

  it('双栏页面先输出左栏全部行，再输出右栏全部行', () => {
    const lines = mergePaddleItemsToLines([
      { text: 'T11:', confidence: 0.97, box: box(59, 80, 58, 25) },
      { text: 'G02 X.9996 Y20.4431+0.02 R20.4675+0.', confidence: 0.95, box: box(557, 87, 465, 24) },
      { text: 'G00 G90 G54 X0.0 Y0.0 S3000 M03 A0.:', confidence: 0.96, box: box(54, 104, 467, 31) },
      { text: 'G01 X17.9793 Y19.6128+0.02:', confidence: 0.94, box: box(562, 110, 342, 25) },
      { text: 'M51;', confidence: 0.9, box: box(40, 353, 69, 30) },
      { text: 'T22;', confidence: 0.9, box: box(563, 354, 58, 29) },
    ], 1070, 900);
    expect(lines.map((line) => line.text)).toEqual([
      'T11:',
      'G00 G90 G54 X0.0 Y0.0 S3000 M03 A0.:',
      'M51;',
      'G02 X.9996 Y20.4431+0.02 R20.4675+0.',
      'G01 X17.9793 Y19.6128+0.02:',
      'T22;',
    ]);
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
      { text: 'EIA T - 0NT180-010(26.10.21YH)' },
      { text: '2 100x 100x W' },
      { text: 'G01%-105.50Y57.28' },
      { text: '2号面刀具夹紧锥销补充润滑油' },
      { text: '%' },
      { text: '(2.25-3.55 PCD CAO XIDAO);' },
      { text: '$O0001.MIN%' },
      { text: '/G0 X0' },
    ]).map((line) => line.text);
    expect(kept).toEqual(['G01691X18.4F5000.', 'G01%-105.50Y57.28', '%', '(2.25-3.55 PCD CAO XIDAO);', '$O0001.MIN%', '/G0 X0']);
  });
});