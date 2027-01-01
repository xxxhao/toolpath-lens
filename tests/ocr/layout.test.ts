import { describe, expect, it } from 'vitest';
import { findBoxColumnBoundaries, findImageColumnGutters } from '../../src/ocr/layout';

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

describe('findBoxColumnBoundaries', () => {
  it('从两栏文本框的纵向覆盖空隙得到分栏边界', () => {
    const items = [
      { text: 'T11:', box: box(59, 80, 58, 25) },
      { text: 'G02 X.9996 Y20.4431+0.02 R20.4675+0.', box: box(557, 87, 465, 24) },
      { text: 'G00 G90 G54 X0.0 Y0.0 S3000 M03 A0.:', box: box(54, 104, 467, 31) },
      { text: 'G01 X17.9793 Y19.6128+0.02:', box: box(562, 110, 342, 25) },
      { text: 'M51;', box: box(40, 353, 69, 30) },
      { text: 'T22;', box: box(563, 354, 58, 29) },
    ];
    const boundaries = findBoxColumnBoundaries(items, 1070, 900);
    expect(boundaries).toHaveLength(1);
    expect(boundaries[0]).toBeGreaterThan(530);
    expect(boundaries[0]).toBeLessThan(560);
  });

  it('单栏程序的框不会被误分为多栏', () => {
    const items = Array.from({ length: 10 }, (_, index) => ({
      text: 'G01 X10. Y20.',
      box: box(40, 100 + index * 45, 500 + (index % 3) * 30, 30),
    }));
    expect(findBoxColumnBoundaries(items, 1000, 900)).toEqual([]);
  });

  it('长注释少量伸入栏缝、栏缝很窄时仍能识别两栏', () => {
    const items = Array.from({ length: 10 }, (_, index) => ({
      text: 'G01 X10. Y20.',
      box: box(40, 100 + index * 45, 500, 30),
    }));
    items.push({ text: 'G0 G90 G54 X106.10 Y90.53 M03 S8000 (LONG)', box: box(40, 145, 710, 30) });
    items.push(...Array.from({ length: 10 }, (_, index) => ({
      text: 'G0 X-1. Y-2.',
      box: box(770, 100 + index * 45, 400, 30),
    })));
    const boundaries = findBoxColumnBoundaries(items, 1800, 800);
    expect(boundaries).toHaveLength(1);
    expect(boundaries[0]).toBeGreaterThan(540);
    expect(boundaries[0]).toBeLessThan(770);
  });
});

describe('findImageColumnGutters', () => {
  it('识别双栏印刷页中间的空白栏缝', () => {
    const width = 1200;
    const height = 700;
    const gray = new Uint8ClampedArray(width * height).fill(240);
    for (let row = 0; row < 10; row++) {
      const y = 100 + row * 50;
      for (let dy = 0; dy < 21; dy++) {
        for (let x = 80; x < 420; x++) gray[(y + dy) * width + x] = 20;
        for (let x = 760; x < 1120; x++) gray[(y + dy) * width + x] = 20;
      }
    }
    const gutters = findImageColumnGutters(gray, width, height);
    expect(gutters).toHaveLength(1);
    expect((gutters[0].x0 + gutters[0].x1) / 2).toBeGreaterThan(560);
    expect((gutters[0].x0 + gutters[0].x1) / 2).toBeLessThan(620);
  });

  it('单栏页不产生分栏，词间窄缝也不会被当成分栏', () => {
    const width = 1200;
    const height = 700;
    const gray = new Uint8ClampedArray(width * height).fill(240);
    for (let row = 0; row < 10; row++) {
      const y = 100 + row * 50;
      for (let dy = 0; dy < 21; dy++) {
        for (let x = 80; x < 1120; x++) {
          // 每行固定有一个 10px 词间隔，不应被误判为双栏。
          if (x === 500 || x === 501 || x === 502 || x === 503 || x === 504 || x === 505 || x === 506 || x === 507 || x === 508 || x === 509) continue;
          gray[(y + dy) * width + x] = 20;
        }
      }
    }
    expect(findImageColumnGutters(gray, width, height)).toEqual([]);
  });
});
