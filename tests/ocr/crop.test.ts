import { describe, expect, it } from 'vitest';
import {
  FULL_CROP,
  clampCropRect,
  dragCropRect,
  getFittedImageBox,
  isFullCrop,
  toPixelCrop,
} from '../../src/ocr/crop';

describe('clampCropRect', () => {
  it('把超出图片范围的选区收拢到 0..1', () => {
    const rect = clampCropRect({ x: 0.8, y: -0.2, width: 0.5, height: 1.4 });
    expect(rect.x).toBe(0.8);
    expect(rect.y).toBe(0);
    expect(rect.width).toBeCloseTo(0.2);
    expect(rect.height).toBe(1);
  });

  it('非法数值回退到整张图片', () => {
    const rect = clampCropRect({ x: Number.NaN, y: 0.2, width: Number.NaN, height: 0.5 });
    expect(rect).toEqual({ x: 0, y: 0.2, width: 1, height: 0.5 });
  });
});

describe('dragCropRect', () => {
  it('整体拖动保持尺寸并限制在图片内', () => {
    const moved = dragCropRect({ x: 0.2, y: 0.2, width: 0.5, height: 0.4 }, 'move', 0.8, -0.5);
    expect(moved).toEqual({ x: 0.5, y: 0, width: 0.5, height: 0.4 });
  });

  it('拖动四角只改变对应的两条边', () => {
    const base = { x: 0.2, y: 0.2, width: 0.5, height: 0.5 };
    const nw = dragCropRect(base, 'nw', -0.1, -0.1);
    expect(nw.x).toBeCloseTo(0.1);
    expect(nw.y).toBeCloseTo(0.1);
    expect(nw.width).toBeCloseTo(0.6);
    expect(nw.height).toBeCloseTo(0.6);
    const se = dragCropRect(base, 'se', 0.1, 0.1);
    expect(se.x).toBeCloseTo(0.2);
    expect(se.y).toBeCloseTo(0.2);
    expect(se.width).toBeCloseTo(0.6);
    expect(se.height).toBeCloseTo(0.6);
    const ne = dragCropRect(base, 'ne', 0.05, -0.05);
    expect(ne.x).toBeCloseTo(0.2);
    expect(ne.y).toBeCloseTo(0.15);
    expect(ne.width).toBeCloseTo(0.55);
    expect(ne.height).toBeCloseTo(0.55);
  });

  it('拖动边缘不越过对边，并保留最小选区', () => {
    const base = { x: 0.2, y: 0.2, width: 0.5, height: 0.5 };
    const west = dragCropRect(base, 'w', 1, 0, 0.1, 0.1);
    expect(west.x).toBeCloseTo(0.6);
    expect(west.width).toBeCloseTo(0.1);
    const east = dragCropRect(base, 'e', -1, 0, 0.1, 0.1);
    expect(east.x).toBeCloseTo(0.2);
    expect(east.width).toBeCloseTo(0.1);
    const south = dragCropRect(base, 's', 0, -1, 0.1, 0.1);
    expect(south.height).toBeCloseTo(0.1);
    expect(south.y).toBeCloseTo(0.2);
  });

  it('向图片外拖动时停在边界而不改变对边', () => {
    const base = { x: 0, y: 0, width: 0.5, height: 0.5 };
    const nw = dragCropRect(base, 'nw', -0.2, -0.3);
    expect(nw).toEqual({ x: 0, y: 0, width: 0.5, height: 0.5 });
    const se = dragCropRect({ x: 0.5, y: 0.5, width: 0.5, height: 0.5 }, 'se', 0.4, 0.4);
    expect(se).toEqual({ x: 0.5, y: 0.5, width: 0.5, height: 0.5 });
  });

  it('非有限增量不改变选区', () => {
    const base = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
    expect(dragCropRect(base, 'move', Number.NaN, 0)).toEqual(base);
  });
});

describe('toPixelCrop', () => {
  it('把归一化选区换算成原图像素', () => {
    expect(toPixelCrop({ x: 0.1, y: 0.25, width: 0.5, height: 0.5 }, 1000, 800))
      .toEqual({ x: 100, y: 200, width: 500, height: 400 });
  });

  it('越界选区收拢后至少保留 1px', () => {
    expect(toPixelCrop({ x: 0.9, y: 0.9, width: 0.5, height: 0.5 }, 1000, 800))
      .toEqual({ x: 900, y: 720, width: 100, height: 80 });
    expect(toPixelCrop({ x: 0.5, y: 0.5, width: 0, height: 0 }, 1000, 800))
      .toEqual({ x: 500, y: 400, width: 1, height: 1 });
  });
});

describe('isFullCrop / getFittedImageBox', () => {
  it('识别整张图片选区', () => {
    expect(isFullCrop(FULL_CROP)).toBe(true);
    expect(isFullCrop({ x: 0.01, y: 0, width: 0.99, height: 1 })).toBe(false);
  });

  it('按比例居中放入舞台，并留出边距', () => {
    const landscape = getFittedImageBox(400, 400, 1000, 500, 20);
    expect(landscape.x).toBeCloseTo(20);
    expect(landscape.y).toBeCloseTo(110);
    expect(landscape.width).toBeCloseTo(360);
    expect(landscape.height).toBeCloseTo(180);
    const portrait = getFittedImageBox(400, 400, 500, 1000, 20);
    expect(portrait.x).toBeCloseTo(110);
    expect(portrait.y).toBeCloseTo(20);
    expect(portrait.width).toBeCloseTo(180);
    expect(portrait.height).toBeCloseTo(360);
    expect(getFittedImageBox(0, 400, 500, 1000)).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });
});
