/**
 * 手动框选裁剪：归一化选区计算（可在 Node 单测）与浏览器 Canvas 裁剪。
 * 选区以原图左上角为原点，x / y / width / height 均为 0..1 的比例。
 */
import { loadImageToCanvas } from './preprocess';

export interface CropRect { x: number; y: number; width: number; height: number; }
export type CropHandle = 'move' | 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';
export interface PixelCrop { x: number; y: number; width: number; height: number; }
export interface FitBox { x: number; y: number; width: number; height: number; }

export const FULL_CROP: CropRect = Object.freeze({ x: 0, y: 0, width: 1, height: 1 });
/** 裁剪后保留的最大边：远高于 OCR 输入的 2200px，同时避免手机 Canvas 尺寸过大。 */
export const CROP_MAX_SIDE = 4096;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** 把一个选区限制在图片范围内。 */
export function clampCropRect(input: Partial<CropRect> | null | undefined): CropRect {
  const x = clamp(finite(input?.x, 0), 0, 1);
  const y = clamp(finite(input?.y, 0), 0, 1);
  const width = clamp(finite(input?.width, 1), 0, 1 - x);
  const height = clamp(finite(input?.height, 1), 0, 1 - y);
  return { x, y, width, height };
}

export function isFullCrop(rect: CropRect, epsilon = 0.002): boolean {
  return rect.x <= epsilon && rect.y <= epsilon && rect.width >= 1 - epsilon && rect.height >= 1 - epsilon;
}

/**
 * 从 start 选区开始拖动某个手柄（或 move 整体移动）dx / dy（归一化比例）。
 * 结果始终留在 0..1 内，且不会小于最小选区尺寸。
 */
export function dragCropRect(
  start: CropRect,
  handle: CropHandle,
  dx: number,
  dy: number,
  minWidth = 0.02,
  minHeight = 0.02,
): CropRect {
  const base = clampCropRect(start);
  const minW = clamp(finite(minWidth, 0.02), 0.001, 0.95);
  const minH = clamp(finite(minHeight, 0.02), 0.001, 0.95);
  const ddx = finite(dx, 0);
  const ddy = finite(dy, 0);
  if (handle === 'move') {
    return {
      x: clamp(base.x + ddx, 0, Math.max(0, 1 - base.width)),
      y: clamp(base.y + ddy, 0, Math.max(0, 1 - base.height)),
      width: base.width,
      height: base.height,
    };
  }
  let left = base.x;
  let right = base.x + base.width;
  let top = base.y;
  let bottom = base.y + base.height;
  const movesLeft = handle === 'w' || handle === 'nw' || handle === 'sw';
  const movesRight = handle === 'e' || handle === 'ne' || handle === 'se';
  const movesTop = handle === 'n' || handle === 'nw' || handle === 'ne';
  const movesBottom = handle === 's' || handle === 'sw' || handle === 'se';
  if (movesLeft) left = clamp(left + ddx, 0, Math.max(0, right - Math.min(minW, right)));
  if (movesRight) right = clamp(right + ddx, Math.min(1, left + minW), 1);
  if (movesTop) top = clamp(top + ddy, 0, Math.max(0, bottom - Math.min(minH, bottom)));
  if (movesBottom) bottom = clamp(bottom + ddy, Math.min(1, top + minH), 1);
  return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

/** 归一化选区 → 源图像素矩形（四舍五入并保证至少 1px，不越界）。 */
export function toPixelCrop(rect: CropRect, imageWidth: number, imageHeight: number): PixelCrop {
  const limitW = Math.max(1, Math.round(finite(imageWidth, 1)));
  const limitH = Math.max(1, Math.round(finite(imageHeight, 1)));
  const r = clampCropRect(rect);
  const x = Math.min(limitW - 1, Math.max(0, Math.round(r.x * limitW)));
  const y = Math.min(limitH - 1, Math.max(0, Math.round(r.y * limitH)));
  const width = Math.max(1, Math.min(limitW - x, Math.round(r.width * limitW)));
  const height = Math.max(1, Math.min(limitH - y, Math.round(r.height * limitH)));
  return { x, y, width, height };
}

/** 计算图片按 contain 方式放入舞台后的绘制区域（留出 padding，避免手柄贴边被裁掉）。 */
export function getFittedImageBox(
  stageWidth: number,
  stageHeight: number,
  imageWidth: number,
  imageHeight: number,
  padding = 20,
): FitBox {
  const sw = Math.max(0, finite(stageWidth, 0));
  const sh = Math.max(0, finite(stageHeight, 0));
  if (sw <= 0 || sh <= 0) return { x: 0, y: 0, width: 0, height: 0 };
  const iw = Math.max(1, finite(imageWidth, 1));
  const ih = Math.max(1, finite(imageHeight, 1));
  const availW = Math.max(1, sw - padding * 2);
  const availH = Math.max(1, sh - padding * 2);
  const scale = Math.min(availW / iw, availH / ih);
  const width = iw * scale;
  const height = ih * scale;
  return { x: (sw - width) / 2, y: (sh - height) / 2, width, height };
}

/** 把选中的图片解码为最长边不超过 maxSide 的归一化画布（已处理 EXIF 方向）。 */
export async function decodeCropSource(source: Blob, maxSide = CROP_MAX_SIDE): Promise<HTMLCanvasElement> {
  const loaded = await loadImageToCanvas(source, maxSide);
  return loaded.canvas;
}

/** 从源画布裁出选中的区域，返回可直接交给 OCR 的彩色画布。 */
export function cropCanvas(source: HTMLCanvasElement, rect: CropRect, maxSide = CROP_MAX_SIDE): HTMLCanvasElement {
  if (typeof document === 'undefined') throw new Error('裁剪需要在浏览器环境运行。');
  const pixel = toPixelCrop(rect, source.width, source.height);
  const scale = Math.min(1, Math.max(1, maxSide) / Math.max(pixel.width, pixel.height));
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(pixel.width * scale));
  out.height = Math.max(1, Math.round(pixel.height * scale));
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('当前浏览器不支持 Canvas 2D，无法裁剪图片。');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(source, pixel.x, pixel.y, pixel.width, pixel.height, 0, 0, out.width, out.height);
  return out;
}

/** 生成仅用于界面预览的本地 object URL；调用方负责在卸载或替换时 revoke。 */
export function canvasToPreviewUrl(canvas: HTMLCanvasElement, quality = 0.88): Promise<string> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (!blob) { reject(new Error('无法生成图片预览。')); return; }
        resolve(URL.createObjectURL(blob));
      }, 'image/jpeg', quality);
    } catch (error) {
      reject(error);
    }
  });
}
