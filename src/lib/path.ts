import type { ToolpathMove, Vec3 } from '../core/types';

/** 回放用时长权重：正常使用模拟器估算；仅有零时长移动时给最小可视时长。 */
export function playbackWeight(move: ToolpathMove): number {
  const d = Number.isFinite(move.durationSec) ? move.durationSec : 0;
  return d > 0 ? d : 0.04;
}

/** 沿 move.points 折线按比例取点，用于坐标读数和播放头。 */
export function interpolateMovePoint(move: ToolpathMove, progress: number): Vec3 {
  const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const pts = move.points.length >= 2 ? move.points : [move.start, move.end];
  if (p <= 0) return pts[0];
  if (p >= 1) return pts[pts.length - 1];
  const segLengths: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    segLengths.push(len);
    total += len;
  }
  if (total <= 1e-12) return pts[pts.length - 1];
  const target = total * p;
  let acc = 0;
  for (let i = 0; i < segLengths.length; i += 1) {
    const len = segLengths[i];
    if (target <= acc + len || i === segLengths.length - 1) {
      const t = len > 1e-12 ? Math.max(0, Math.min(1, (target - acc) / len)) : 1;
      const a = pts[i];
      const b = pts[i + 1];
      return {
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        z: a.z + (b.z - a.z) * t,
      };
    }
    acc += len;
  }
  return pts[pts.length - 1];
}

/** 找到时间轴对应的 move 下标与块内进度；time 以秒计，cumulative 为前缀和。 */
export function locatePlayback(cumulative: number[], time: number): { index: number; progress: number } {
  const total = cumulative[cumulative.length - 1] ?? 0;
  if (total <= 0 || time <= 0) return { index: -1, progress: 0 };
  if (time >= total) return { index: cumulative.length - 1, progress: 1 };
  let lo = 0;
  let hi = cumulative.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cumulative[mid] <= time) lo = mid + 1;
    else hi = mid;
  }
  const index = Math.max(0, lo - 1);
  const start = index === 0 ? 0 : cumulative[index - 1];
  const end = cumulative[index];
  const dur = end - start;
  const progress = dur > 1e-9 ? Math.max(0, Math.min(1, (time - start) / dur)) : 1;
  return { index, progress };
}

export function buildPlaybackCumulative(moves: ToolpathMove[]): { cumulative: number[]; total: number } {
  const cumulative: number[] = [];
  let acc = 0;
  for (const move of moves) {
    acc += playbackWeight(move);
    cumulative.push(acc);
  }
  return { cumulative, total: acc };
}

