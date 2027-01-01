import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Check, Crop, Maximize2, RefreshCw, X } from 'lucide-react';
import {
  FULL_CROP,
  clampCropRect,
  dragCropRect,
  getFittedImageBox,
  isFullCrop,
  toPixelCrop,
  type CropHandle,
  type CropRect,
} from '../ocr/crop';
import './imageCropper.css';

interface ImageCropperProps {
  imageUrl: string;
  imageWidth: number;
  imageHeight: number;
  initialRect?: CropRect;
  fileName?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (rect: CropRect) => void;
}

interface DragState {
  pointerId: number;
  handle: CropHandle;
  startX: number;
  startY: number;
  startRect: CropRect;
}

const STAGE_PADDING = 20;

const HANDLES: Array<{ id: CropHandle; label: string; className: string }> = [
  { id: 'n', label: '上边', className: 'crop-handle-n' },
  { id: 's', label: '下边', className: 'crop-handle-s' },
  { id: 'e', label: '右边', className: 'crop-handle-e' },
  { id: 'w', label: '左边', className: 'crop-handle-w' },
  { id: 'nw', label: '左上角', className: 'crop-handle-nw crop-corner' },
  { id: 'ne', label: '右上角', className: 'crop-handle-ne crop-corner' },
  { id: 'sw', label: '左下角', className: 'crop-handle-sw crop-corner' },
  { id: 'se', label: '右下角', className: 'crop-handle-se crop-corner' },
];

export default function ImageCropper({
  imageUrl,
  imageWidth,
  imageHeight,
  initialRect,
  fileName,
  busy = false,
  onCancel,
  onConfirm,
}: ImageCropperProps) {
  const [rect, setRect] = useState<CropRect>(() => clampCropRect(initialRect ?? FULL_CROP));
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [dragging, setDragging] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);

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
      if (e.key !== 'Escape') return;
      if (busy) return;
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

  const display = useMemo(
    () => getFittedImageBox(stageSize.width, stageSize.height, imageWidth, imageHeight, STAGE_PADDING),
    [stageSize, imageWidth, imageHeight],
  );
  const pixels = useMemo(() => toPixelCrop(rect, imageWidth, imageHeight), [rect, imageWidth, imageHeight]);
  const full = isFullCrop(rect);
  const minNormW = Math.max(0.02, Math.min(0.5, 44 / Math.max(1, display.width)));
  const minNormH = Math.max(0.02, Math.min(0.5, 44 / Math.max(1, display.height)));

  const beginDrag = (e: ReactPointerEvent, handle: CropHandle) => {
    if (busy) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = {
      pointerId: e.pointerId,
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startRect: rect,
    };
    try { boxRef.current?.setPointerCapture(e.pointerId); } catch { /* 指针可能已释放 */ }
    setDragging(true);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.preventDefault();
    const dx = (e.clientX - drag.startX) / Math.max(1, display.width);
    const dy = (e.clientY - drag.startY) / Math.max(1, display.height);
    setRect(dragCropRect(drag.startRect, drag.handle, dx, dy, minNormW, minNormH));
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try {
      if (boxRef.current?.hasPointerCapture(e.pointerId)) boxRef.current.releasePointerCapture(e.pointerId);
    } catch { /* 指针可能已释放 */ }
    setDragging(false);
  };

  const onLostPointerCapture = () => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragging(false);
  };

  const onBoxKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (busy) return;
    const step = e.shiftKey ? 0.05 : 0.01;
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowUp') dy = -step;
    else if (e.key === 'ArrowDown') dy = step;
    else return;
    e.preventDefault();
    setRect((prev) => dragCropRect(prev, 'move', dx, dy, minNormW, minNormH));
  };

  const confirmCurrent = () => {
    if (!busy) onConfirm(clampCropRect(rect));
  };

  const confirmFull = () => {
    if (!busy) onConfirm(FULL_CROP);
  };

  return createPortal(
    <div
      className="crop-backdrop"
      role="presentation"
      onPointerDown={(e) => { if (e.target === e.currentTarget && !busy) onCancel(); }}
    >
      <div className="crop-panel" role="dialog" aria-modal="true" aria-labelledby="crop-title" aria-describedby="crop-desc">
        <header className="crop-head">
          <div>
            <span className="eyebrow">MANUAL CROP</span>
            <h2 id="crop-title"><Crop size={19} /> 手动截取识别区域</h2>
          </div>
          <button type="button" className="crop-close" onClick={onCancel} disabled={busy} aria-label="取消截取">
            <X size={18} />
          </button>
        </header>

        <p className="crop-hint" id="crop-desc">拖动四角或边缘调整选区，也可拖动框内移动；只保留程序文字，识别会更准。</p>

        <div className="crop-stage" ref={stageRef}>
          {display.width > 0 && display.height > 0 && (
            <div
              className="crop-image-layer"
              style={{ left: display.x, top: display.y, width: display.width, height: display.height }}
            >
              <img className="crop-source-img" src={imageUrl} alt="待截取的原图" draggable={false} />
              <div
                ref={boxRef}
                className={'crop-box' + (dragging ? ' is-dragging' : '')}
                style={{
                  left: (rect.x * 100) + '%',
                  top: (rect.y * 100) + '%',
                  width: (rect.width * 100) + '%',
                  height: (rect.height * 100) + '%',
                }}
                role="group"
                tabIndex={0}
                aria-label={'截取选区，' + pixels.width + ' × ' + pixels.height + ' 像素；拖动或用方向键移动'}
                onPointerDown={(e) => beginDrag(e, 'move')}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onLostPointerCapture={onLostPointerCapture}
                onKeyDown={onBoxKeyDown}
              >
                <div className="crop-grid" aria-hidden="true" />
                {HANDLES.map((handle) => (
                  <button
                    key={handle.id}
                    type="button"
                    tabIndex={-1}
                    className={'crop-handle ' + handle.className}
                    aria-label={'调整选区' + handle.label}
                    onPointerDown={(e) => beginDrag(e, handle.id)}
                  />
                ))}
              </div>
            </div>
          )}
          {busy && (
            <div className="crop-busy" role="status" aria-live="polite">
              <RefreshCw size={16} className="spin-icon" /> 正在准备裁剪图…
            </div>
          )}
        </div>

        <div className="crop-foot">
          <div className="crop-foot-row">
            <span className="crop-size">选区 <strong>{pixels.width} × {pixels.height}</strong> px</span>
            {fileName && <span className="crop-file-name" title={fileName}>{fileName}</span>}
            {!full && (
              <button type="button" className="crop-reset-link" onClick={() => setRect(FULL_CROP)} disabled={busy}>
                <Maximize2 size={12} /> 重置全图
              </button>
            )}
          </div>

          <div className="crop-actions">
            {!full && (
              <button type="button" className="btn btn-ghost btn-small crop-whole-btn" onClick={confirmFull} disabled={busy}>
                整张识别
              </button>
            )}
            <button type="button" className="btn btn-secondary btn-small" onClick={onCancel} disabled={busy}>
              取消
            </button>
            <button type="button" className="btn btn-primary btn-small crop-confirm" onClick={confirmCurrent} disabled={busy}>
              {busy ? <RefreshCw size={15} className="spin-icon" /> : <Check size={15} />}
              {busy ? '处理中…' : full ? '识别整张图片' : '裁剪并识别'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
