import { describe, expect, it } from 'vitest';
import {
  applyContrastStretch,
  computeStretchRange,
  estimateSkewAngle,
  grayMedian,
  sauvolaBinarize,
} from '../../src/ocr/preprocess';

function blank(width: number, height: number, value = 255): Uint8ClampedArray {
  return new Uint8ClampedArray(width * height).fill(value);
}

function drawTiltedLines(width: number, height: number, tiltDeg: number, bg = 255, ink = 0): Uint8ClampedArray {
  const gray = blank(width, height, bg);
  const slope = Math.tan((tiltDeg * Math.PI) / 180);
  for (let line = 0; line < 4; line++) {
    const base = height * 0.2 + line * height * 0.18;
    for (let x = 40; x < width - 40; x++) {
      const y = Math.round(base + slope * (x - width / 2));
      for (let t = -1; t <= 1; t++) {
        const yy = y + t;
        if (yy >= 0 && yy < height) gray[yy * width + x] = ink;
      }
    }
  }
  return gray;
}

describe('computeStretchRange / applyContrastStretch', () => {
  it('找到分位区间并拉伸到 0..255', () => {
    const gray = new Uint8ClampedArray(100).fill(100);
    for (let i = 0; i < 10; i++) gray[i] = 40;
    for (let i = 90; i < 100; i++) gray[i] = 180;
    const range = computeStretchRange(gray);
    expect(range).toEqual({ low: 40, high: 180 });
    const out = applyContrastStretch(gray, range, 1);
    expect(out[0]).toBe(0);
    expect(out[50]).toBe(Math.round((100 - 40) * 255 / 140));
    expect(out[99]).toBe(255);
  });

  it('全白或近纯色图片不放大噪声', () => {
    expect(computeStretchRange(new Uint8ClampedArray(50).fill(255))).toEqual({ low: 0, high: 255 });
    const nearlyFlat = new Uint8ClampedArray(50).fill(200);
    nearlyFlat[0] = 203;
    expect(computeStretchRange(nearlyFlat)).toEqual({ low: 0, high: 255 });
  });

  it('contrast > 1 围绕 128 调整并限制范围', () => {
    const gray = new Uint8Array([100, 128, 150]);
    const out = applyContrastStretch(gray, { low: 0, high: 255 }, 2);
    expect(out[0]).toBe(72);
    expect(out[1]).toBe(128);
    expect(out[2]).toBe(172);
    const clamped = applyContrastStretch(new Uint8Array([0, 255]), { low: 0, high: 255 }, 9);
    expect(clamped[0]).toBe(0);
    expect(clamped[1]).toBe(255);
  });
});

describe('estimateSkewAngle · 投影轮廓法', () => {
  it('水平文字线返回 0', () => {
    const gray = drawTiltedLines(600, 240, 0);
    expect(Math.abs(estimateSkewAngle(gray, 600, 240, 8))).toBeLessThan(0.3);
  });

  it('文字向右下倾斜 4° 时返回约 -4° 的纠偏角', () => {
    const gray = drawTiltedLines(600, 240, 4);
    const angle = estimateSkewAngle(gray, 600, 240, 8);
    expect(angle).toBeLessThan(-3.2);
    expect(angle).toBeGreaterThan(-4.8);
  });

  it('文字向右上倾斜 5° 时返回正角', () => {
    const gray = drawTiltedLines(600, 240, -5);
    const angle = estimateSkewAngle(gray, 600, 240, 8);
    expect(angle).toBeGreaterThan(4);
    expect(angle).toBeLessThan(6);
  });

  it('深色背景上的浅色文字也能判断倾斜方向', () => {
    const gray = drawTiltedLines(600, 240, 3, 10, 240);
    const angle = estimateSkewAngle(gray, 600, 240, 8);
    expect(angle).toBeLessThan(-2.2);
    expect(angle).toBeGreaterThan(-3.8);
  });

  it('空白图与无效参数返回 0', () => {
    expect(estimateSkewAngle(blank(100, 100), 100, 100, 8)).toBe(0);
    expect(estimateSkewAngle(blank(100, 100), 100, 100, 0)).toBe(0);
    expect(estimateSkewAngle(new Uint8ClampedArray(4), 100, 100, 8)).toBe(0);
  });
});

describe('grayMedian', () => {
  it('偶数样本返回中位亮度', () => {
    expect(grayMedian(new Uint8Array([250, 10, 30, 40]))).toBe(30);
    expect(grayMedian(new Uint8Array(10).fill(0))).toBe(0);
  });
});

describe('sauvolaBinarize', () => {
  it('白底上的黑色块变成黑字白底', () => {
    const w = 96;
    const h = 96;
    const gray = new Uint8ClampedArray(w * h).fill(240);
    for (let y = 24; y < 72; y++) for (let x = 24; x < 72; x++) gray[y * w + x] = 0;
    const out = sauvolaBinarize(gray, w, h, 0.2, 12);
    expect(out[48 * w + 48]).toBe(0);
    expect(out[5 * w + 5]).toBe(255);
    // 整块黑区域内部应全部为 0，白底区域全部为 255。
    let blackCount = 0;
    let whiteCount = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const isBlack = x >= 24 && x < 72 && y >= 24 && y < 72;
      if (isBlack && out[y * w + x] === 0) blackCount++;
      if (!isBlack && y > 14 && y < 82 && x > 14 && x < 82 && out[y * w + x] === 255) whiteCount++;
    }
    expect(blackCount).toBe(48 * 48);
    expect(whiteCount).toBeGreaterThan(0);
    expect(new Set(Array.from(out)).size).toBe(2);
  });

  it('均匀空白图输出全白（不把背景二值化成黑）', () => {
    const out = sauvolaBinarize(new Uint8ClampedArray(64 * 64).fill(200), 64, 64, 0.2, 10);
    expect(Array.from(out).every((v) => v === 255)).toBe(true);
  });
});

describe('estimateSkewAngle · 密集点阵与抗噪', () => {
  it('大图密集倾斜文字仍能识别约 8° 纠偏角（不被采样混叠清零）', () => {
    const width = 1400;
    const height = 1000;
    const gray = new Uint8ClampedArray(width * height).fill(245);
    const tan = Math.tan((8 * Math.PI) / 180);
    const cx = width / 2;
    for (let line = 0; line < 12; line++) {
      const base = 170 + line * 62;
      for (let x = 60; x < width - 60; x++) {
        const yc = base - tan * (x - cx);
        for (let dy = -2; dy <= 2; dy++) {
          const y = Math.round(yc) + dy;
          if (y >= 0 && y < height) gray[y * width + x] = 20;
        }
      }
    }
    const angle = estimateSkewAngle(gray, width, height, 10);
    expect(angle).toBeGreaterThan(6.2);
    expect(angle).toBeLessThan(9.5);
  });

  it('随机噪声与低对比度波动不会误判为倾斜', () => {
    const width = 640;
    const height = 480;
    const gray = new Uint8ClampedArray(width * height);
    let seed = 123456789;
    for (let i = 0; i < gray.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      gray[i] = (seed >>> 24) & 255;
    }
    expect(estimateSkewAngle(gray, width, height, 10)).toBe(0);
  });
});
