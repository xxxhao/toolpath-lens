import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Check, Eye, Maximize2, RefreshCw, X } from 'lucide-react';
import './imagePreview.css';

interface ImagePreviewConfirmProps {
  imageUrl: string;
  imageWidth: number;
  imageHeight: number;
  fileName?: string;
  busy?: boolean;
  onCancel: () => void;
  onReselect: () => void;
  onConfirm: () => void;
}

interface Point {
  x: number;
  y: number;
}

interface ZoomGesture {
  mode: 'pan' | 'pinch';
  startX: number;
  startY: number;
  startOffset: Point;
  startScale: number;
  startDistance: number;
}

const MIN_SCALE = 1;
const MAX_SCALE = 6;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 选图后的放大确认弹层：双指/滚轮放大、拖动查看细节，确认后才进入截取。 */
export default function ImagePreviewConfirm({
  imageUrl,
  imageWidth,
  imageHeight,
  fileName,
  busy = false,
  onCancel,
  onReselect,
  onConfirm,
}: ImagePreviewConfirmProps) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pointersRef = useRef<Map<number, Point>>(new Map());
  const gestureRef = useRef<ZoomGesture | null>(null);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const measure = () => {
      const nextW = stage.clientWidth;
      const nextH = stage.clientHeight;
      setStageSize((prev) => (prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH }));
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(measure);
      observer.observe(stage);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || busy) return;
      e.preventDefault();
      onCancel();
    };
    window.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [busy, onCancel]);

  const fit = useMemo(() => {
    if (!stageSize.width || !stageSize.height || !imageWidth || !imageHeight) return { width: 0, height: 0 };
    const ratio = Math.min(stageSize.width / imageWidth, stageSize.height / imageHeight);
    return { width: imageWidth * ratio, height: imageHeight * ratio };
  }, [stageSize, imageWidth, imageHeight]);

  const clampOffset = (next: Point, nextScale: number): Point => {
    const maxX = Math.max(0, (fit.width * (nextScale - 1)) / 2);
    const maxY = Math.max(0, (fit.height * (nextScale - 1)) / 2);
    return { x: clamp(next.x, -maxX, maxX), y: clamp(next.y, -maxY, maxY) };
  };

  const applyZoom = (target: number) => {
    if (busy) return;
    const next = clamp(Math.round(target * 100) / 100, MIN_SCALE, MAX_SCALE);
    setScale(next);
    setOffset((prev) => (next <= 1 ? { x: 0, y: 0 } : clampOffset(prev, next)));
  };

  useEffect(() => {
    setOffset((prev) => (scale <= 1 ? { x: 0, y: 0 } : clampOffset(prev, scale)));
    // 只在预览区尺寸变化（旋转/窗口缩放）时重新约束偏移；缩放本身由 applyZoom/捏合更新。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fit.width, fit.height]);

  // 原生非 passive wheel 监听，确保在移动端 WebView / 桌面浏览器都能阻止页面滚动并缩放图片。
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (busy) return;
      const next = clamp(scale * (event.deltaY < 0 ? 1.18 : 1 / 1.18), MIN_SCALE, MAX_SCALE);
      setScale(next);
      setOffset((prev) => (next <= 1 ? { x: 0, y: 0 } : clampOffset(prev, next)));
    };
    stage.addEventListener('wheel', handleWheel, { passive: false });
    return () => stage.removeEventListener('wheel', handleWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scale, busy, fit.width, fit.height]);

  const beginGesture = () => {
    const points = Array.from(pointersRef.current.values());
    if (points.length >= 2) {
      const [a, b] = points;
      gestureRef.current = {
        mode: 'pinch',
        startX: 0,
        startY: 0,
        startOffset: offset,
        startScale: scale,
        startDistance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      };
    } else if (points.length === 1) {
      gestureRef.current = {
        mode: 'pan',
        startX: points[0].x,
        startY: points[0].y,
        startOffset: offset,
        startScale: scale,
        startDistance: 0,
      };
    } else {
      gestureRef.current = null;
    }
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (busy) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // 工具栏按钮在预览区内：不要把点击捕获给预览舞台，否则按钮的 click 会被吞掉。
    const target = e.target as Element | null;
    if (target && typeof target.closest === 'function' && target.closest('.preview-toolbar')) return;
    e.preventDefault();
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { stageRef.current?.setPointerCapture(e.pointerId); } catch { /* 指针可能已释放 */ }
    beginGesture();
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    e.preventDefault();
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const points = Array.from(pointersRef.current.values());
    const gesture = gestureRef.current;
    if (!gesture) return;
    if (points.length >= 2 && gesture.mode === 'pinch') {
      const [a, b] = points;
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (gesture.startDistance > 0) {
        const next = clamp((gesture.startScale * distance) / gesture.startDistance, MIN_SCALE, MAX_SCALE);
        setScale(next);
        setOffset(clampOffset(gesture.startOffset, next));
      }
    } else if (points.length === 1 && gesture.mode === 'pan' && scale > 1) {
      const point = points[0];
      setOffset(clampOffset({
        x: gesture.startOffset.x + (point.x - gesture.startX),
        y: gesture.startOffset.y + (point.y - gesture.startY),
      }, scale));
    }
  };

  const onPointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.delete(e.pointerId);
    try {
      if (stageRef.current?.hasPointerCapture(e.pointerId)) stageRef.current.releasePointerCapture(e.pointerId);
    } catch { /* 指针可能已释放 */ }
    if (pointersRef.current.size === 0) gestureRef.current = null;
    else beginGesture();
  };

  return createPortal(
    <div
      className="preview-backdrop"
      role="presentation"
      onPointerDown={(e) => { if (e.target === e.currentTarget && !busy) onCancel(); }}
    >
      <div className="preview-panel" role="dialog" aria-modal="true" aria-labelledby="preview-title" aria-describedby="preview-desc">
        <header className="preview-head">
          <div>
            <span className="eyebrow">PHOTO PREVIEW</span>
            <h2 id="preview-title"><Eye size={19} /> 先放大看清，再确认使用</h2>
          </div>
          <button type="button" className="preview-close" onClick={onCancel} disabled={busy} aria-label="取消选择这张图片">
            <X size={18} />
          </button>
        </header>

        <p className="preview-hint" id="preview-desc">双指捏合或滚轮放大，拖动查看细节；确认后才进入手动截取，不会一点就选。</p>

        <div
          className="preview-stage"
          ref={stageRef}
          role="group"
          aria-label={'照片预览，当前 ' + Math.round(scale * 100) + '%，可放大、拖动查看'}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onDoubleClick={() => applyZoom(scale > 1.05 ? 1 : 2.5)}
        >
          {fit.width > 0 && fit.height > 0 && (
            <img
              className="preview-img"
              src={imageUrl}
              alt="待确认的程序照片"
              draggable={false}
              style={{
                width: fit.width,
                height: fit.height,
                transform: 'translate(-50%, -50%) translate(' + offset.x + 'px, ' + offset.y + 'px) scale(' + scale + ')',
              }}
            />
          )}
          <div className="preview-toolbar" role="group" aria-label="图片缩放">
            <button type="button" className="preview-zoom-btn" onClick={() => applyZoom(scale / 1.35)} disabled={busy || scale <= MIN_SCALE} aria-label="缩小图片">−</button>
            <span className="preview-zoom-value" aria-live="polite">{Math.round(scale * 100)}%</span>
            <button type="button" className="preview-zoom-btn" onClick={() => applyZoom(scale * 1.35)} disabled={busy || scale >= MAX_SCALE} aria-label="放大图片">+</button>
            <button type="button" className="preview-fit-btn" onClick={() => applyZoom(1)} disabled={busy || scale <= MIN_SCALE}>
              <Maximize2 size={12} /> 适应
            </button>
          </div>
          {scale <= MIN_SCALE && !busy && (
            <div className="preview-zoom-hint"><Eye size={12} /> 双指或滚轮放大，拖动查看</div>
          )}
          {busy && (
            <div className="preview-busy" role="status" aria-live="polite">
              <RefreshCw size={16} className="spin-icon" /> 正在读取照片…
            </div>
          )}
        </div>

        <div className="preview-foot">
          <div className="preview-meta">
            <span className="preview-file-name" title={fileName}>{fileName || '照片'}</span>
            <span className="preview-dims">{imageWidth} × {imageHeight} px</span>
          </div>
          <div className="preview-actions">
            <button type="button" className="btn btn-secondary preview-reselect" onClick={onReselect} disabled={busy}>
              <RefreshCw size={14} /> 重新选择
            </button>
            <button type="button" className="btn btn-primary preview-confirm" onClick={onConfirm} disabled={busy}>
              <Check size={15} /> 确认使用，下一步截取
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
