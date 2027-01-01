import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { ReactElement } from 'react';
import type { ToolpathMove, Vec3 } from '../core/types';
import './toolpathViewer.css';

export type ViewMode = '3d' | 'xy' | 'xz' | 'yz';

export interface ToolpathViewerProps {
  moves: ToolpathMove[];
  /** -1 表示尚未开始；其余为已移动到该下标 move 的终点。 */
  currentMoveIndex?: number;
  /**
   * 当前 move 内的插值进度（0..1），默认 0。
   * 未传、0 时保持停在当前 move 终点；>0 时沿该 move 的 points 折线按弧长插值。
   */
  currentProgress?: number;
  viewMode: ViewMode;
  showRapid?: boolean;
  showFeed?: boolean;
  showGrid?: boolean;
  /** 变化时重置视角并自适应全部刀路。 */
  fitSignal?: number;
  className?: string;
}

type StyleKey = 'rapid' | 'linear' | 'arc' | 'plunge' | 'cycle';

interface StyleDef {
  color: string;
  width: number;
  dash: [number, number] | null;
  alpha: number;
}

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const DEFAULT_YAW = -42;
const DEFAULT_POLAR = 58;
const MIN_SCALE = 0.0015;
const MAX_SCALE = 30000;
const UI_FONT = '"Manrope", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
const MONO_FONT = '"JetBrains Mono", ui-monospace, "SFMono-Regular", Consolas, monospace';

const STYLE_DEFS: Record<StyleKey, StyleDef> = {
  rapid: { color: '#f6b44c', width: 1.35, dash: [5, 4], alpha: 0.95 },
  linear: { color: '#35e0c4', width: 1.7, dash: null, alpha: 0.97 },
  arc: { color: '#71a8ff', width: 2.1, dash: null, alpha: 0.98 },
  plunge: { color: '#ff8a64', width: 1.85, dash: null, alpha: 0.96 },
  cycle: { color: '#22b5a1', width: 1.55, dash: null, alpha: 0.93 },
};

const STYLE_ORDER: StyleKey[] = ['rapid', 'cycle', 'linear', 'plunge', 'arc'];
const DIM_ALPHA: Record<StyleKey, number> = {
  rapid: 0.16,
  linear: 0.22,
  arc: 0.24,
  plunge: 0.22,
  cycle: 0.2,
};

const AXES = [
  { label: 'X', color: '#ff8972', x: 1, y: 0, z: 0 },
  { label: 'Y', color: '#5ee3b1', x: 0, y: 1, z: 0 },
  { label: 'Z', color: '#71a8ff', x: 0, y: 0, z: 1 },
];

type Projector = (x: number, y: number, z: number, out: Float64Array) => void;

interface PreparedMove {
  index: number;
  move: ToolpathMove;
  points: Vec3[];
  style: StyleKey;
  /** 每个采样点到起点的累计折线长度，用于刀具在 move 内平滑插值。 */
  cumulative: Float64Array;
}

interface PreparedData {
  items: PreparedMove[];
  zMin: number;
  zMax: number;
  xyBounds: { minX: number; maxX: number; minY: number; maxY: number };
}

interface ProjectedMove {
  index: number;
  style: StyleKey;
  path: Path2D;
}

interface ProjectionChunk {
  firstIndex: number;
  lastIndex: number;
  moves: ProjectedMove[];
  paths: Partial<Record<StyleKey, Path2D>>;
}

interface Bounds2D {
  minH: number;
  maxH: number;
  minV: number;
  maxV: number;
}

interface ProjectionCache {
  input: PreparedData;
  key: string;
  projector: Projector;
  /** 当前过滤条件下可见刀路的包围盒；没有可见刀路时回退为全部刀路。 */
  bounds: Bounds2D;
  allPaths: Partial<Record<StyleKey, Path2D>>;
  chunks: ProjectionChunk[];
  byIndex: Array<ProjectedMove | undefined>;
  ends: Float64Array;
  startH: number;
  startV: number;
  shadowPath?: Path2D;
  visibleCount: number;
}

interface ViewState {
  /** 像素 / 毫米 */
  scale: number;
  tx: number;
  ty: number;
  yaw: number;
  polar: number;
}

interface RenderOptions {
  viewMode: ViewMode;
  currentMoveIndex: number;
  currentProgress: number;
  showGrid: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function styleKeyForMove(move: ToolpathMove): StyleKey {
  if (move.kind === 'rapid') return 'rapid';
  if (move.kind === 'arc') return 'arc';
  if (move.isCycle) return 'cycle';
  if (move.kind === 'plunge') return 'plunge';
  return 'linear';
}

function cumulativeLengths(points: Vec3[]): Float64Array {
  const lengths = new Float64Array(points.length);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    lengths[i] = lengths[i - 1] + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  }
  return lengths;
}

/** 按弧长在 move 的 points 折线上取点。progress 必须在 (0, 1) 内才插值。 */
function pointAtProgress(item: PreparedMove, progress: number): Vec3 {
  const pts = item.points;
  const last = pts.length - 1;
  if (pts.length < 2 || progress <= 0 || progress >= 1) {
    return progress <= 0 ? item.move.end : pts[last];
  }
  const total = item.cumulative[last];
  if (!(total > 1e-9)) return pts[last];
  const target = total * progress;

  let lo = 1;
  let hi = last;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (item.cumulative[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  const segEnd = item.cumulative[lo];
  const segStart = item.cumulative[lo - 1];
  const segLen = segEnd - segStart;
  const t = segLen > 0 ? clamp((target - segStart) / segLen, 0, 1) : 1;
  const a = pts[lo - 1];
  const b = pts[lo];
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

function makeProjector(viewMode: ViewMode, yawDeg: number, polarDeg: number): Projector {
  if (viewMode === '3d') {
    const az = yawDeg * DEG;
    const el = (90 - polarDeg) * DEG;
    const sinA = Math.sin(az);
    const cosA = Math.cos(az);
    const sinE = Math.sin(el);
    const cosE = Math.cos(el);
    // 相机位于 az / el 方向，正交投影到 (right, up)。raw 坐标：h 向右，v 向上。
    return (x, y, z, out) => {
      out[0] = -sinA * x + cosA * y;
      out[1] = -cosA * sinE * x - sinA * sinE * y + cosE * z;
    };
  }
  if (viewMode === 'xy') {
    return (x, y, _z, out) => {
      out[0] = x;
      out[1] = y;
    };
  }
  if (viewMode === 'xz') {
    return (x, _y, z, out) => {
      out[0] = x;
      out[1] = z;
    };
  }
  return (_x, y, z, out) => {
    out[0] = y;
    out[1] = z;
  };
}

function buildProjection(
  input: PreparedData,
  viewMode: ViewMode,
  yaw: number,
  polar: number,
  showRapid: boolean,
  showFeed: boolean,
): ProjectionCache {
  const key = `${viewMode}|${yaw.toFixed(4)}|${polar.toFixed(4)}|${showRapid ? 1 : 0}|${showFeed ? 1 : 0}`;
  const projector = makeProjector(viewMode, yaw, polar);
  const count = input.items.length;
  const ends = new Float64Array(count * 2);
  const byIndex: Array<ProjectedMove | undefined> = new Array(count);
  const allPaths: Partial<Record<StyleKey, Path2D>> = {};
  const chunks: ProjectionChunk[] = [];
  const out = new Float64Array(2);
  const shadowPath = viewMode === '3d' ? new Path2D() : undefined;
  const shadowZ = input.zMin;

  let minH = Infinity;
  let maxH = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  let allMinH = Infinity;
  let allMaxH = -Infinity;
  let allMinV = Infinity;
  let allMaxV = -Infinity;
  let startH = 0;
  let startV = 0;
  let visibleCount = 0;
  let currentChunk: ProjectionChunk | null = null;

  for (const item of input.items) {
    const pts = item.points;
    const visible = item.style === 'rapid' ? showRapid : showFeed;
    const path = visible ? new Path2D() : null;
    let firstH = 0;
    let firstV = 0;

    for (let j = 0; j < pts.length; j++) {
      const p = pts[j];
      projector(p.x, p.y, p.z, out);
      const h = out[0];
      const v = out[1];

      allMinH = Math.min(allMinH, h);
      allMaxH = Math.max(allMaxH, h);
      allMinV = Math.min(allMinV, v);
      allMaxV = Math.max(allMaxV, v);

      if (j === 0) {
        firstH = h;
        firstV = v;
        if (item.index === 0) {
          startH = h;
          startV = v;
        }
        if (path) path.moveTo(h, v);
      } else if (path) {
        path.lineTo(h, v);
      }

      if (j === pts.length - 1) {
        ends[item.index * 2] = h;
        ends[item.index * 2 + 1] = v;
      }

      if (visible) {
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }

      if (shadowPath && visible) {
        projector(p.x, p.y, shadowZ, out);
        if (j === 0) shadowPath.moveTo(out[0], out[1]);
        else shadowPath.lineTo(out[0], out[1]);
      }
    }

    if (!visible || !path) continue;
    visibleCount += 1;

    // 每条移动基于首尾投影（points 首尾即 start/end，已在上方投影）。
    const projected: ProjectedMove = { index: item.index, style: item.style, path };
    byIndex[item.index] = projected;

    let group = allPaths[item.style];
    if (!group) {
      group = new Path2D();
      allPaths[item.style] = group;
    }
    group.addPath(path);

    if (!currentChunk || currentChunk.moves.length >= 64) {
      currentChunk = {
        firstIndex: item.index,
        lastIndex: item.index,
        moves: [],
        paths: {},
      };
      chunks.push(currentChunk);
    }
    currentChunk.moves.push(projected);
    currentChunk.lastIndex = item.index;
    let chunkGroup = currentChunk.paths[item.style];
    if (!chunkGroup) {
      chunkGroup = new Path2D();
      currentChunk.paths[item.style] = chunkGroup;
    }
    chunkGroup.addPath(path);

    // firstH / firstV 保留给类型收窄之外的场景（首点也是终点时使用）。
    void firstH;
    void firstV;
  }

  if (!Number.isFinite(allMinH)) {
    allMinH = allMaxH = allMinV = allMaxV = 0;
  }
  const bounds: Bounds2D =
    visibleCount > 0
      ? { minH, maxH, minV, maxV }
      : { minH: allMinH, maxH: allMaxH, minV: allMinV, maxV: allMaxV };

  return {
    input,
    key,
    projector,
    bounds,
    allPaths,
    chunks,
    byIndex,
    ends,
    startH,
    startV,
    shadowPath,
    visibleCount,
  };
}

function niceStep(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  const exponent = Math.floor(Math.log10(raw));
  const base = Math.pow(10, exponent);
  const fraction = raw / base;
  let nice: number;
  if (fraction <= 1) nice = 1;
  else if (fraction <= 2) nice = 2;
  else if (fraction <= 5) nice = 5;
  else nice = 10;
  return nice * base;
}

function formatTick(value: number, step: number): string {
  if (Math.abs(value) < step * 1e-6) return '0';
  const abs = Math.abs(value);
  if (abs >= 100000 || abs < 0.001) {
    return value.toExponential(0).replace('e+', 'e');
  }
  const decimals = clamp(-Math.floor(Math.log10(step)), 0, 3);
  const text = value.toFixed(decimals);
  return /^-0(\.0+)?$/.test(text) ? '0' : text;
}

function zoomAround(
  view: ViewState,
  factor: number,
  pivotX: number,
  pivotY: number,
  panX = 0,
  panY = 0,
): void {
  const nextScale = clamp(view.scale * factor, MIN_SCALE, MAX_SCALE);
  if (!Number.isFinite(nextScale) || nextScale <= 0) return;
  const realFactor = nextScale / view.scale;
  view.tx = pivotX - (pivotX - view.tx) * realFactor + panX;
  view.ty = pivotY - (pivotY - view.ty) * realFactor + panY;
  view.scale = nextScale;
}

function paintBackground(ctx: CanvasRenderingContext2D, w: number, h: number, dpr: number): void {
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const glowX = w * 0.36;
  const glowY = h * 0.18;
  const radius = Math.max(w, h) * 0.96;
  const gradient = ctx.createRadialGradient(glowX, glowY, 0, glowX, glowY, radius);
  gradient.addColorStop(0, '#172a35');
  gradient.addColorStop(0.42, '#0e1a22');
  gradient.addColorStop(1, '#070c11');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);

  const shade = ctx.createLinearGradient(0, h * 0.55, 0, h);
  shade.addColorStop(0, 'rgba(3, 7, 11, 0)');
  shade.addColorStop(1, 'rgba(3, 7, 11, 0.42)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

function drawEmptyState(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  dpr: number,
  showGrid: boolean,
): void {
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  if (showGrid) {
    ctx.strokeStyle = 'rgba(139, 178, 190, 0.055)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    const step = 28;
    const offsetX = (w % step) / 2;
    const offsetY = (h % step) / 2;
    for (let x = offsetX; x < w; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = offsetY; y < h; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();
    // 中心附近十字更淡
    ctx.strokeStyle = 'rgba(139, 178, 190, 0.075)';
    ctx.beginPath();
    ctx.moveTo(w / 2, 0);
    ctx.lineTo(w / 2, h);
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();
  }

  const iconY = h / 2 - 18;
  ctx.save();
  ctx.translate(w / 2, iconY);
  ctx.strokeStyle = 'rgba(111, 205, 193, 0.32)';
  ctx.lineWidth = 1.2;
  ctx.setLineDash([3, 4]);
  ctx.beginPath();
  ctx.arc(0, 0, 20, 0, TAU);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.beginPath();
  ctx.moveTo(-11, 7);
  ctx.lineTo(-3, -2);
  ctx.lineTo(3, 3);
  ctx.lineTo(11, -8);
  ctx.strokeStyle = 'rgba(126, 223, 209, 0.62)';
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.fillStyle = '#35e0c4';
  for (const [px, py] of [
    [-11, 7],
    [-3, -2],
    [3, 3],
    [11, -8],
  ]) {
    ctx.beginPath();
    ctx.arc(px, py, 1.6, 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  if (w >= 340) {
    ctx.fillStyle = 'rgba(224, 240, 243, 0.86)';
    ctx.font = `600 13px ${UI_FONT}`;
    ctx.fillText('暂无刀路 · 导入或输入程序后自动计算', w / 2, h / 2 + 30);
    ctx.fillStyle = 'rgba(158, 186, 193, 0.58)';
    ctx.font = `500 10.5px ${UI_FONT}`;
    ctx.fillText('支持 发那科 / 马扎克 / 大隈 / 兄弟', w / 2, h / 2 + 50);
  } else {
    ctx.fillStyle = 'rgba(224, 240, 243, 0.86)';
    ctx.font = `600 13px ${UI_FONT}`;
    ctx.fillText('暂无刀路', w / 2, h / 2 + 28);
    ctx.fillStyle = 'rgba(158, 186, 193, 0.62)';
    ctx.font = `500 11px ${UI_FONT}`;
    ctx.fillText('导入或输入程序后自动计算', w / 2, h / 2 + 48);
  }
  ctx.restore();
}

function drawGrid2D(
  ctx: CanvasRenderingContext2D,
  view: ViewState,
  w: number,
  h: number,
  dpr: number,
): void {
  const { scale, tx, ty } = view;
  if (!Number.isFinite(scale) || scale <= 0) return;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const step = niceStep(64 / scale);
  const hMin = (0 - tx) / scale;
  const hMax = (w - tx) / scale;
  const vMin = (ty - h) / scale;
  const vMax = ty / scale;
  const i0 = Math.ceil(hMin / step - 1e-9);
  const i1 = Math.floor(hMax / step + 1e-9);
  const j0 = Math.ceil(vMin / step - 1e-9);
  const j1 = Math.floor(vMax / step + 1e-9);

  const minor = new Path2D();
  const major = new Path2D();
  const xMajor: number[] = [];
  const yMajor: number[] = [];

  for (let i = i0; i <= i1 && i - i0 < 160; i++) {
    const x = i * step * scale + tx;
    const target = i % 5 === 0 ? major : minor;
    target.moveTo(x, 0);
    target.lineTo(x, h);
    if (i % 5 === 0) xMajor.push(i);
  }
  for (let j = j0; j <= j1 && j - j0 < 160; j++) {
    const y = ty - j * step * scale;
    const target = j % 5 === 0 ? major : minor;
    target.moveTo(0, y);
    target.lineTo(w, y);
    if (j % 5 === 0) yMajor.push(j);
  }

  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(139, 178, 190, 0.07)';
  ctx.stroke(minor);
  ctx.strokeStyle = 'rgba(139, 178, 190, 0.135)';
  ctx.stroke(major);

  // 工件零线
  ctx.strokeStyle = 'rgba(190, 220, 226, 0.20)';
  ctx.beginPath();
  if (hMin <= 0 && hMax >= 0) {
    ctx.moveTo(tx, 0);
    ctx.lineTo(tx, h);
  }
  if (vMin <= 0 && vMax >= 0) {
    ctx.moveTo(0, ty);
    ctx.lineTo(w, ty);
  }
  ctx.stroke();

  ctx.fillStyle = 'rgba(174, 199, 205, 0.48)';
  ctx.font = `500 9px ${MONO_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  for (const i of xMajor) {
    const x = i * step * scale + tx;
    if (x < 18 || x > w - 102) continue;
    ctx.fillText(formatTick(i * step, step), x, h - 8);
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const j of yMajor) {
    const y = ty - j * step * scale;
    if (y < 16 || y > h - 58) continue;
    ctx.fillText(formatTick(j * step, step), 8, y);
  }

  ctx.restore();
}

function drawGround3D(
  ctx: CanvasRenderingContext2D,
  cache: ProjectionCache,
  input: PreparedData,
  view: ViewState,
  w: number,
  h: number,
  dpr: number,
): void {
  const { scale, tx, ty } = view;
  if (!Number.isFinite(scale) || scale <= 0) return;

  const xy = input.xyBounds;
  let step = niceStep(64 / scale);
  const viewportPad = (Math.max(w, h) / scale) * 0.24;

  let ix0 = 0;
  let ix1 = 0;
  let iy0 = 0;
  let iy1 = 0;
  for (let guard = 0; guard < 24; guard++) {
    const pad = Math.max(step * 2, viewportPad);
    ix0 = Math.floor((xy.minX - pad) / step);
    ix1 = Math.ceil((xy.maxX + pad) / step);
    iy0 = Math.floor((xy.minY - pad) / step);
    iy1 = Math.ceil((xy.maxY + pad) / step);
    if (ix1 - ix0 <= 70 && iy1 - iy0 <= 70) break;
    step *= 2;
  }
  // 防止异常输入造成空转或巨量绘制。
  if (ix1 - ix0 > 220) ix1 = ix0 + 220;
  if (iy1 - iy0 > 220) iy1 = iy0 + 220;

  const z = input.zMin;
  const out = new Float64Array(2);
  const projector = cache.projector;
  const minor = new Path2D();
  const major = new Path2D();

  for (let ix = ix0; ix <= ix1; ix++) {
    const x = ix * step;
    const target = Math.abs(ix) % 5 === 0 ? major : minor;
    projector(x, iy0 * step, z, out);
    target.moveTo(out[0], out[1]);
    projector(x, iy1 * step, z, out);
    target.lineTo(out[0], out[1]);
  }
  for (let iy = iy0; iy <= iy1; iy++) {
    const y = iy * step;
    const target = Math.abs(iy) % 5 === 0 ? major : minor;
    projector(ix0 * step, y, z, out);
    target.moveTo(out[0], out[1]);
    projector(ix1 * step, y, z, out);
    target.lineTo(out[0], out[1]);
  }

  const ground = new Path2D();
  projector(ix0 * step, iy0 * step, z, out);
  ground.moveTo(out[0], out[1]);
  projector(ix1 * step, iy0 * step, z, out);
  ground.lineTo(out[0], out[1]);
  projector(ix1 * step, iy1 * step, z, out);
  ground.lineTo(out[0], out[1]);
  projector(ix0 * step, iy1 * step, z, out);
  ground.lineTo(out[0], out[1]);
  ground.closePath();

  ctx.save();
  ctx.setTransform(dpr * scale, 0, 0, -dpr * scale, dpr * tx, dpr * ty);
  ctx.fillStyle = 'rgba(9, 21, 28, 0.36)';
  ctx.fill(ground);
  ctx.lineWidth = 1 / scale;
  ctx.strokeStyle = 'rgba(125, 169, 182, 0.085)';
  ctx.stroke(minor);
  ctx.strokeStyle = 'rgba(125, 169, 182, 0.145)';
  ctx.stroke(major);
  ctx.restore();
}

function drawGroundBox3D(
  ctx: CanvasRenderingContext2D,
  cache: ProjectionCache,
  input: PreparedData,
  scale: number,
): void {
  const zSpan = input.zMax - input.zMin;
  if (!Number.isFinite(zSpan) || zSpan < 1e-6) return;

  const xy = input.xyBounds;
  const corners: Array<[number, number]> = [
    [xy.minX, xy.minY],
    [xy.maxX, xy.minY],
    [xy.maxX, xy.maxY],
    [xy.minX, xy.maxY],
  ];
  const projector = cache.projector;
  const out = new Float64Array(2);
  const path = new Path2D();
  for (const [x, y] of corners) {
    projector(x, y, input.zMin, out);
    path.moveTo(out[0], out[1]);
    projector(x, y, input.zMax, out);
    path.lineTo(out[0], out[1]);
  }
  ctx.save();
  ctx.lineWidth = 1 / scale;
  ctx.setLineDash([3 / scale, 5 / scale]);
  ctx.strokeStyle = 'rgba(143, 183, 195, 0.13)';
  ctx.stroke(path);
  ctx.restore();
}

function strokePath(
  ctx: CanvasRenderingContext2D,
  path: Path2D,
  styleKey: StyleKey,
  scale: number,
  alpha: number,
  widthExtra = 0,
): void {
  const style = STYLE_DEFS[styleKey];
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = style.color;
  ctx.lineWidth = (style.width + widthExtra) / scale;
  ctx.setLineDash(style.dash ? [style.dash[0] / scale, style.dash[1] / scale] : []);
  ctx.stroke(path);
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
}

function drawPaths(
  ctx: CanvasRenderingContext2D,
  cache: ProjectionCache,
  view: ViewState,
  input: PreparedData,
  currentMoveIndex: number,
): void {
  const { scale } = view;
  const lastIndex = input.items.length - 1;
  const partial = currentMoveIndex >= 0;
  const current = partial ? clamp(currentMoveIndex, 0, lastIndex) : -1;

  if (!partial) {
    for (const styleKey of STYLE_ORDER) {
      const path = cache.allPaths[styleKey];
      if (path) strokePath(ctx, path, styleKey, scale, STYLE_DEFS[styleKey].alpha);
    }
    return;
  }

  // 未执行部分：同一组路径低透明度。
  for (const styleKey of STYLE_ORDER) {
    const path = cache.allPaths[styleKey];
    if (path) strokePath(ctx, path, styleKey, scale, DIM_ALPHA[styleKey]);
  }

  // 已执行部分：按 64 段分块整块描边，只有包含当前下标的块逐段描边。
  for (const chunk of cache.chunks) {
    if (chunk.firstIndex > current) break;
    if (chunk.lastIndex <= current) {
      for (const styleKey of STYLE_ORDER) {
        const path = chunk.paths[styleKey];
        if (path) strokePath(ctx, path, styleKey, scale, STYLE_DEFS[styleKey].alpha);
      }
    } else {
      for (const pm of chunk.moves) {
        if (pm.index > current) break;
        strokePath(ctx, pm.path, pm.style, scale, STYLE_DEFS[pm.style].alpha);
      }
      break;
    }
  }

  const active = current >= 0 ? cache.byIndex[current] : undefined;
  if (active) {
    strokePath(ctx, active.path, active.style, scale, 0.24, 3.2);
    strokePath(ctx, active.path, active.style, scale, 1, 0.75);
  }
}

function drawMarker(
  ctx: CanvasRenderingContext2D,
  cache: ProjectionCache,
  input: PreparedData,
  view: ViewState,
  viewMode: ViewMode,
  currentMoveIndex: number,
  currentProgress: number,
  w: number,
  h: number,
  dpr: number,
): void {
  const count = input.items.length;
  if (count === 0) return;
  const { scale, tx, ty } = view;
  const projected = currentMoveIndex >= 0;
  const idx = projected ? clamp(currentMoveIndex, 0, count - 1) : 0;

  let hRaw: number;
  let vRaw: number;
  let world: Vec3;
  let markerColor = '#eafffb';

  if (projected) {
    const item = input.items[idx];
    // 约定：未传 / 0 时停在 move 终点；>0 时沿 points 折线按弧长插值，1 即终点。
    const rawProgress = clamp(Number.isFinite(currentProgress) ? currentProgress : 0, 0, 1);
    world = rawProgress > 0 ? pointAtProgress(item, rawProgress) : item.move.end;
    markerColor = STYLE_DEFS[item.style].color;
  } else {
    world = input.items[0].move.start;
  }
  const projectedPoint = new Float64Array(2);
  cache.projector(world.x, world.y, world.z, projectedPoint);
  hRaw = projectedPoint[0];
  vRaw = projectedPoint[1];

  const sx = hRaw * scale + tx;
  const sy = ty - vRaw * scale;
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) return;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  if (viewMode === '3d') {
    const out = new Float64Array(2);
    cache.projector(world.x, world.y, input.zMin, out);
    const gx = out[0] * scale + tx;
    const gy = ty - out[1] * scale;

    // 当前刀具到 XY 地面的 Z 高度引线。
    ctx.strokeStyle = 'rgba(234, 255, 251, 0.30)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(gx, gy);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = 'rgba(234, 255, 251, 0.12)';
    ctx.beginPath();
    ctx.ellipse(gx, gy, 5, 2.4, 0, 0, TAU);
    ctx.fill();
  }

  // 只在接近可视区时绘制标记，避免离屏阴影过大。
  if (sx < -40 || sx > w + 40 || sy < -40 || sy > h + 40) {
    ctx.restore();
    return;
  }

  // 十字准星
  ctx.strokeStyle = 'rgba(234, 255, 251, 0.26)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(sx - 14, sy);
  ctx.lineTo(sx + 14, sy);
  ctx.moveTo(sx, sy - 14);
  ctx.lineTo(sx, sy + 14);
  ctx.stroke();

  // 外圈
  ctx.strokeStyle = markerColor;
  ctx.globalAlpha = 0.42;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(sx, sy, 8.5, 0, TAU);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // 发光圆点
  ctx.shadowColor = markerColor;
  ctx.shadowBlur = 16;
  ctx.fillStyle = markerColor;
  ctx.beginPath();
  ctx.arc(sx, sy, 4.8, 0, TAU);
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(sx, sy, 4.8, 0, TAU);
  ctx.stroke();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.beginPath();
  ctx.arc(sx, sy, 1.75, 0, TAU);
  ctx.fill();

  ctx.restore();
}

function drawTriad(
  ctx: CanvasRenderingContext2D,
  cache: ProjectionCache,
  w: number,
  h: number,
  dpr: number,
): void {
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const ox = 27;
  const oy = h - 28;
  const out = new Float64Array(2);

  ctx.fillStyle = 'rgba(7, 13, 18, 0.42)';
  ctx.beginPath();
  ctx.arc(ox, oy, 26, 0, TAU);
  ctx.fill();

  for (const axis of AXES) {
    cache.projector(axis.x, axis.y, axis.z, out);
    const dx = out[0];
    const dy = -out[1];
    const len = Math.hypot(dx, dy);
    if (len < 0.06) continue;
    const nx = dx / len;
    const ny = dy / len;
    const arm = 17;
    const ex = ox + nx * arm;
    const ey = oy + ny * arm;

    ctx.strokeStyle = axis.color;
    ctx.fillStyle = axis.color;
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = 1.45;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ex, ey);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(ex, ey);
    ctx.lineTo(ex - nx * 5 - ny * 2.6, ey - ny * 5 + nx * 2.6);
    ctx.moveTo(ex, ey);
    ctx.lineTo(ex - nx * 5 + ny * 2.6, ey - ny * 5 - nx * 2.6);
    ctx.stroke();

    ctx.globalAlpha = 0.95;
    ctx.font = `700 9px ${MONO_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(axis.label, ox + nx * 24, oy + ny * 24);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

function drawHint(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  dpr: number,
  viewMode: ViewMode,
): void {
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.font = `500 10px ${UI_FONT}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(210, 228, 232, 0.54)';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 4;
  const hint = viewMode === '3d' ? '拖动旋转 · 双指缩放' : '拖动平移 · 双指缩放';
  ctx.fillText(hint, w - 12, h - 11);
  ctx.restore();
}

function renderScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  dpr: number,
  input: PreparedData,
  cache: ProjectionCache,
  view: ViewState,
  opts: RenderOptions,
): void {
  paintBackground(ctx, w, h, dpr);

  if (input.items.length === 0) {
    drawEmptyState(ctx, w, h, dpr, opts.showGrid);
    return;
  }
  if (!Number.isFinite(view.scale) || view.scale <= 0) return;

  if (opts.showGrid) {
    if (opts.viewMode === '3d') drawGround3D(ctx, cache, input, view, w, h, dpr);
    else drawGrid2D(ctx, view, w, h, dpr);
  }

  ctx.save();
  ctx.setTransform(dpr * view.scale, 0, 0, -dpr * view.scale, dpr * view.tx, dpr * view.ty);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (opts.viewMode === '3d') {
    if (opts.showGrid) {
      drawGroundBox3D(ctx, cache, input, view.scale);
      if (cache.shadowPath) {
        ctx.globalAlpha = 0.07;
        ctx.strokeStyle = '#8be9df';
        ctx.lineWidth = 2.4 / view.scale;
        ctx.setLineDash([]);
        ctx.stroke(cache.shadowPath);
        ctx.globalAlpha = 1;
      }
    }
  }

  drawPaths(ctx, cache, view, input, opts.currentMoveIndex);
  ctx.restore();

  drawMarker(
    ctx,
    cache,
    input,
    view,
    opts.viewMode,
    opts.currentMoveIndex,
    opts.currentProgress,
    w,
    h,
    dpr,
  );
  drawTriad(ctx, cache, w, h, dpr);
  drawHint(ctx, w, h, dpr, opts.viewMode);
}

/** 兼容实现：把 points 视作渲染采样点，缺失时退回 start/end。 */
function prepareData(moves: ToolpathMove[]): PreparedData {
  const items: PreparedMove[] = moves.map((move, index) => {
    const points =
      Array.isArray(move.points) && move.points.length >= 2 ? move.points : [move.start, move.end];
    return {
      index,
      move,
      points,
      style: styleKeyForMove(move),
      cumulative: cumulativeLengths(points),
    };
  });

  let zMin = Infinity;
  let zMax = -Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const item of items) {
    for (const p of item.points) {
      if (p.z < zMin) zMin = p.z;
      if (p.z > zMax) zMax = p.z;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(zMin)) {
    zMin = zMax = 0;
    minX = maxX = minY = maxY = 0;
  }

  return { items, zMin, zMax, xyBounds: { minX, maxX, minY, maxY } };
}

const EMPTY_DATA: PreparedData = {
  items: [],
  zMin: 0,
  zMax: 0,
  xyBounds: { minX: 0, maxX: 0, minY: 0, maxY: 0 },
};

export default function ToolpathViewer(props: ToolpathViewerProps): ReactElement {
  const { moves, viewMode, fitSignal = 0, className } = props;

  const figureRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  const prepared = useMemo<PreparedData>(
    () => (moves && moves.length > 0 ? prepareData(moves) : EMPTY_DATA),
    [moves],
  );
  const preparedRef = useRef<PreparedData>(prepared);
  preparedRef.current = prepared;

  const viewRef = useRef<ViewState>({
    scale: 0,
    tx: 0,
    ty: 0,
    yaw: DEFAULT_YAW,
    polar: DEFAULT_POLAR,
  });
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  const cacheRef = useRef<ProjectionCache | null>(null);
  const pendingFitRef = useRef(true);
  const hasSizedRef = useRef(false);
  const rafRef = useRef(0);

  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const dragRef = useRef<{ pointerId: number; lastX: number; lastY: number } | null>(null);
  const pinchRef = useRef<{ dist: number; cx: number; cy: number } | null>(null);

  const drawRef = useRef<() => void>(() => {});
  const fitRef = useRef<() => boolean>(() => false);

  const ensureProjection = useCallback(
    (
      input: PreparedData,
      mode: ViewMode,
      yaw: number,
      polar: number,
      rapidVisible: boolean,
      feedVisible: boolean,
    ): ProjectionCache => {
      const key = `${mode}|${yaw.toFixed(4)}|${polar.toFixed(4)}|${rapidVisible ? 1 : 0}|${feedVisible ? 1 : 0}`;
      const existing = cacheRef.current;
      if (existing && existing.input === input && existing.key === key) return existing;
      const next = buildProjection(input, mode, yaw, polar, rapidVisible, feedVisible);
      cacheRef.current = next;
      return next;
    },
    [],
  );

  const requestDraw = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = 0;
      drawRef.current();
    });
  }, []);

  const fitView = (): boolean => {
    const size = sizeRef.current;
    if (size.w <= 0 || size.h <= 0) return false;
    const input = preparedRef.current;
    if (input.items.length === 0) return false;

    const currentProps = propsRef.current;
    const view = viewRef.current;
    const mode = currentProps.viewMode;
    const cache = ensureProjection(
      input,
      mode,
      view.yaw,
      view.polar,
      currentProps.showRapid !== false,
      currentProps.showFeed !== false,
    );
    const bounds = cache.bounds;
    if (
      !bounds ||
      !Number.isFinite(bounds.minH) ||
      !Number.isFinite(bounds.maxH) ||
      !Number.isFinite(bounds.minV) ||
      !Number.isFinite(bounds.maxV)
    ) {
      return false;
    }

    const spanH = bounds.maxH - bounds.minH;
    const spanV = bounds.maxV - bounds.minV;
    const marginLeft = 32;
    const marginRight = 32;
    const marginTop = Math.min(30, Math.max(12, size.h * 0.1));
    const marginBottom = Math.min(58, Math.max(28, size.h * 0.18));
    const availW = Math.max(20, size.w - marginLeft - marginRight);
    const availH = Math.max(20, size.h - marginTop - marginBottom);

    let nextScale: number;
    if (spanH < 1e-6 && spanV < 1e-6) {
      nextScale = 60;
    } else {
      const byW = spanH > 1e-6 ? availW / spanH : Infinity;
      const byH = spanV > 1e-6 ? availH / spanV : Infinity;
      const raw = Math.min(byW, byH);
      nextScale = Number.isFinite(raw) ? raw : 60;
    }
    nextScale = clamp(nextScale, MIN_SCALE, MAX_SCALE);

    const centerX = marginLeft + availW / 2;
    const centerY = marginTop + availH / 2;
    const midH = (bounds.minH + bounds.maxH) / 2;
    const midV = (bounds.minV + bounds.maxV) / 2;

    view.scale = nextScale;
    view.tx = centerX - midH * nextScale;
    view.ty = centerY + midV * nextScale;
    return true;
  };

  fitRef.current = fitView;

  drawRef.current = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { w, h, dpr } = sizeRef.current;
    if (w <= 0 || h <= 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const currentProps = propsRef.current;
    const input = preparedRef.current;
    const view = viewRef.current;

    ctx.save();
    if (input.items.length === 0) {
      renderScene(ctx, w, h, dpr, input, null as unknown as ProjectionCache, view, {
        viewMode: currentProps.viewMode,
        currentMoveIndex: currentProps.currentMoveIndex ?? -1,
        currentProgress: currentProps.currentProgress ?? 0,
        showGrid: currentProps.showGrid !== false,
      });
      ctx.restore();
      return;
    }

    const cache = ensureProjection(
      input,
      currentProps.viewMode,
      view.yaw,
      view.polar,
      currentProps.showRapid !== false,
      currentProps.showFeed !== false,
    );
    if (view.scale <= 0) {
      // 尚未 fit（例如容器刚显示出来）；由事务性 fit 触发后重绘。
      ctx.restore();
      return;
    }

    renderScene(ctx, w, h, dpr, input, cache, view, {
      viewMode: currentProps.viewMode,
      currentMoveIndex: currentProps.currentMoveIndex ?? -1,
      currentProgress: currentProps.currentProgress ?? 0,
      showGrid: currentProps.showGrid !== false,
    });
    ctx.restore();
  };

  // 容器尺寸监听（ResizeObserver）+ 指针 / 滚轮交互。只绑定一次。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const syncSize = () => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.round(rect.width);
      const h = Math.round(rect.height);
      const dpr = clamp(window.devicePixelRatio || 1, 1, 3);
      if (w <= 0 || h <= 0) {
        sizeRef.current = { w: 0, h: 0, dpr };
        return;
      }
      const pixelW = Math.round(w * dpr);
      const pixelH = Math.round(h * dpr);
      if (canvas.width !== pixelW || canvas.height !== pixelH) {
        canvas.width = pixelW;
        canvas.height = pixelH;
      }
      sizeRef.current = { w, h, dpr };
      if (!hasSizedRef.current || pendingFitRef.current) {
        hasSizedRef.current = true;
        if (fitRef.current()) pendingFitRef.current = false;
      }
      requestDraw();
    };

    const observer = new ResizeObserver(syncSize);
    observer.observe(canvas);
    syncSize();

    const localPoint = (e: PointerEvent | WheelEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    const removePointer = (id: number) => {
      const pointers = pointersRef.current;
      if (!pointers.has(id)) return;
      pointers.delete(id);
      pinchRef.current = null;
      if (pointers.size === 1) {
        const [remainingId, p] = pointers.entries().next().value as [number, { x: number; y: number }];
        dragRef.current = { pointerId: remainingId, lastX: p.x, lastY: p.y };
      } else {
        dragRef.current = null;
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const p = localPoint(e);
      pointersRef.current.set(e.pointerId, p);
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // 某些浏览器在指针已释放时会抛错，忽略即可。
      }
      if (pointersRef.current.size === 1) {
        dragRef.current = { pointerId: e.pointerId, lastX: p.x, lastY: p.y };
        pinchRef.current = null;
      } else if (pointersRef.current.size === 2) {
        const [a, b] = Array.from(pointersRef.current.values());
        pinchRef.current = {
          dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
          cx: (a.x + b.x) / 2,
          cy: (a.y + b.y) / 2,
        };
        dragRef.current = null;
      }
      e.preventDefault();
    };

    const onPointerMove = (e: PointerEvent) => {
      const pointers = pointersRef.current;
      if (!pointers.has(e.pointerId)) return;
      const p = localPoint(e);
      pointers.set(e.pointerId, p);
      const view = viewRef.current;
      const currentProps = propsRef.current;

      if (pointers.size >= 2) {
        const [a, b] = Array.from(pointers.values());
        const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
        const cx = (a.x + b.x) / 2;
        const cy = (a.y + b.y) / 2;
        const prev = pinchRef.current;
        if (prev) {
          const factor = clamp(dist / Math.max(prev.dist, 1), 0.2, 5);
          zoomAround(view, factor, prev.cx, prev.cy, cx - prev.cx, cy - prev.cy);
        }
        pinchRef.current = { dist, cx, cy };
        requestDraw();
        e.preventDefault();
        return;
      }

      if (pointers.size === 1 && dragRef.current && dragRef.current.pointerId === e.pointerId) {
        const drag = dragRef.current;
        const dx = p.x - drag.lastX;
        const dy = p.y - drag.lastY;
        drag.lastX = p.x;
        drag.lastY = p.y;
        if (dx === 0 && dy === 0) return;
        if (currentProps.viewMode === '3d') {
          view.yaw -= dx * 0.45;
          view.polar = clamp(view.polar - dy * 0.35, 12, 82);
        } else {
          view.tx += dx;
          view.ty += dy;
        }
        requestDraw();
        e.preventDefault();
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      removePointer(e.pointerId);
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = localPoint(e);
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const factor = clamp(Math.exp(-delta * 0.0012), 0.2, 5);
      zoomAround(viewRef.current, factor, p.x, p.y);
      requestDraw();
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('lostpointercapture', onPointerUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      observer.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('lostpointercapture', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
      pointersRef.current.clear();
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, [requestDraw]);

  // 数据变化、视图切换或 fitSignal 变化时重新自适应。ensureProjection 会按参数失效缓存。
  useEffect(() => {
    pendingFitRef.current = true;
    if (fitRef.current()) pendingFitRef.current = false;
    requestDraw();
  }, [prepared, viewMode, fitSignal, requestDraw]);

  // 任意 prop 变化后重绘（currentMoveIndex 播放时只触发重绘，不重建投影缓存）。
  useEffect(() => {
    requestDraw();
  });

  const handleDoubleClick = () => {
    pendingFitRef.current = true;
    if (fitRef.current()) pendingFitRef.current = false;
    requestDraw();
  };

  const modeLabel = viewMode === '3d' ? '3D 视图' : `${viewMode.toUpperCase()} 视图`;
  const ariaLabel =
    prepared.items.length === 0
      ? '刀路预览：暂无刀路'
      : `刀路预览：${prepared.items.length} 段移动，${modeLabel}`;

  return (
    <figure
      ref={figureRef}
      className={['tp-viewer', prepared.items.length === 0 ? 'tp-viewer--empty' : '', className ?? '']
        .filter(Boolean)
        .join(' ')}
      aria-label="刀路查看器"
    >
      <canvas
        ref={canvasRef}
        className="tp-viewer__canvas"
        role="img"
        aria-label={ariaLabel}
        onDoubleClick={handleDoubleClick}
      />
    </figure>
  );
}
