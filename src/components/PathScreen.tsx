import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  AlertTriangle,
  Box,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Info,
  Maximize,
  Pause,
  Play,
  RotateCcw,
  Route,
} from 'lucide-react';
import type { SimDiagnostic, SimulationResult } from '../core/types';
import { formatClock, formatInt, formatMm } from '../lib/format';
import { buildPlaybackCumulative, interpolateMovePoint, locatePlayback } from '../lib/path';
import ToolpathViewer from './ToolpathViewer';

type ViewMode = '3d' | 'xy' | 'xz' | 'yz';

interface PathScreenProps {
  result: SimulationResult;
  docName: string;
  onJumpToLine: (line: number) => void;
  onGoToCode: () => void;
}

const SPEEDS = [0.25, 0.5, 1, 2, 5, 10, 20, 60, 200];
const DEFAULT_SPEED_INDEX = 4;
const VIEWS: Array<{ id: ViewMode; label: string }> = [
  { id: '3d', label: '3D' },
  { id: 'xy', label: 'XY' },
  { id: 'xz', label: 'XZ' },
  { id: 'yz', label: 'YZ' },
];

interface DiagnosticsPanelProps {
  diagnostics: SimDiagnostic[];
  onJumpToLine: (line: number) => void;
}

const DiagnosticsPanel = memo(function DiagnosticsPanel({ diagnostics, onJumpToLine }: DiagnosticsPanelProps) {
  const sorted = useMemo(() => {
    const rank: Record<SimDiagnostic['severity'], number> = { error: 0, warning: 1, info: 2 };
    return [...diagnostics].sort((a, b) => rank[a.severity] - rank[b.severity] || a.line - b.line);
  }, [diagnostics]);

  const counts = useMemo(() => ({
    error: sorted.filter((d) => d.severity === 'error').length,
    warning: sorted.filter((d) => d.severity === 'warning').length,
    info: sorted.filter((d) => d.severity === 'info').length,
  }), [sorted]);

  if (!sorted.length) {
    return (
      <section className="diag-panel" aria-label="校验与诊断">
        <div className="diag-head">
          <h3>校验与诊断</h3>
          <span className="badge badge-ok"><CircleCheck size={13} /> 通过</span>
        </div>
        <div className="diag-empty">
          <span className="diag-empty-icon"><CircleCheck size={20} /></span>
          <div>
            <strong>未发现语法问题</strong>
            <p>已按所选机床子集解析。上机前仍请核对刀具、夹具与干涉。</p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="diag-panel" aria-label="校验与诊断">
      <div className="diag-head">
        <h3>校验与诊断 <span className="diag-total">{sorted.length}</span></h3>
        <div className="diag-counts">
          {counts.error > 0 && <span className="mini-count is-error"><CircleAlert size={12} /> {counts.error}</span>}
          {counts.warning > 0 && <span className="mini-count is-warning"><AlertTriangle size={12} /> {counts.warning}</span>}
          {counts.info > 0 && <span className="mini-count is-info"><Info size={12} /> {counts.info}</span>}
        </div>
      </div>
      <div className="diag-list">
        {sorted.map((d) => {
          const clickable = d.line > 0;
          const icon: ReactNode = d.severity === 'error' ? <CircleAlert size={16} /> : d.severity === 'warning' ? <AlertTriangle size={16} /> : <Info size={16} />;
          return (
            <button
              key={d.id}
              type="button"
              className={`diag-item is-${d.severity}`}
              onClick={() => clickable && onJumpToLine(d.line)}
              disabled={!clickable}
              title={clickable ? `跳转到第 ${d.line} 行` : undefined}
            >
              <span className="diag-icon">{icon}</span>
              <span className="diag-text">
                <span className="diag-message">{d.message}</span>
                <span className="diag-meta">
                  <span className="diag-line">{clickable ? `L${d.line}` : '全局'}</span>
                  <span>{d.code}</span>
                  {d.hint && <span className="diag-hint">{d.hint}</span>}
                </span>
              </span>
              {clickable && <ChevronRight className="diag-chevron" size={16} />}
            </button>
          );
        })}
      </div>
    </section>
  );
});

interface StatCardProps {
  label: string;
  value: string;
  detail: string;
}

const StatCard = memo(function StatCard({ label, value, detail }: StatCardProps) {
  return (
    <div className="stat-card">
      <span className="stat-label">{label}</span>
      <strong className="stat-value">{value}</strong>
      <span className="stat-detail">{detail}</span>
    </div>
  );
});

export default function PathScreen({ result, docName, onJumpToLine, onGoToCode }: PathScreenProps) {
  const { moves, stats, diagnostics, dialectNote } = result;
  const [viewMode, setViewMode] = useState<ViewMode>('3d');
  const [showRapid, setShowRapid] = useState(true);
  const [showFeed, setShowFeed] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [fitSignal, setFitSignal] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speedIndex, setSpeedIndex] = useState(DEFAULT_SPEED_INDEX);
  const [playhead, setPlayhead] = useState(0);
  const playheadRef = useRef(0);

  const { cumulative, total } = useMemo(() => buildPlaybackCumulative(moves), [moves]);
  const speed = SPEEDS[speedIndex];
  const speedFill = SPEEDS.length > 1 ? (speedIndex / (SPEEDS.length - 1)) * 100 : 0;
  const speedDisabled = !moves.length || total <= 0;
  const changeSpeed = (next: number) => setSpeedIndex(Math.max(0, Math.min(SPEEDS.length - 1, Math.round(next))));

  const setTime = useCallback((value: number) => {
    const clamped = Math.max(0, Math.min(total, value));
    playheadRef.current = clamped;
    setPlayhead(clamped);
  }, [total]);

  useEffect(() => {
    setPlaying(false);
    playheadRef.current = 0;
    setPlayhead(0);
  }, [result]);

  useEffect(() => {
    if (!playing) return undefined;
    if (total <= 0) {
      setPlaying(false);
      return undefined;
    }
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      let next = playheadRef.current + dt * speed;
      if (next >= total) {
        next = total;
        playheadRef.current = next;
        setPlayhead(next);
        setPlaying(false);
        return;
      }
      playheadRef.current = next;
      setPlayhead(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, total]);

  const position = useMemo(() => locatePlayback(cumulative, playhead), [cumulative, playhead]);
  const currentMove = position.index >= 0 ? moves[position.index] : undefined;
  const currentPoint = currentMove ? interpolateMovePoint(currentMove, position.progress) : moves[0]?.start;
  const progressPct = total > 0 ? Math.min(100, Math.max(0, (playhead / total) * 100)) : 0;

  const handlePlay = () => {
    if (total <= 0 || !moves.length) return;
    if (playing) {
      setPlaying(false);
      return;
    }
    if (playheadRef.current >= total - 0.001) setTime(0);
    setPlaying(true);
  };

  const handleReset = () => {
    setPlaying(false);
    setTime(0);
  };

  const toolsLabel = stats.tools.length
    ? stats.tools.slice(0, 2).map((n) => `T${String(n).padStart(2, '0')}`).join(' · ') + (stats.tools.length > 2 ? ` +${stats.tools.length - 2}` : '')
    : '—';

  return (
    <section className="screen screen-path" aria-label="刀路模拟">
      <div className="path-title-row">
        <div className="path-title-text">
          <span className="eyebrow">TOOLPATH BACKPLOT</span>
          <h2>刀路模拟</h2>
        </div>
        <span className="dialect-note" title={dialectNote}>{dialectNote}</span>
      </div>

      <div className="viewer-shell">
        <ToolpathViewer
          moves={moves}
          currentMoveIndex={position.index}
          currentProgress={position.progress}
          viewMode={viewMode}
          showRapid={showRapid}
          showFeed={showFeed}
          showGrid={showGrid}
          fitSignal={fitSignal}
        />
        <div className="viewer-top-left" role="group" aria-label="视图方向">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              className={`view-chip ${viewMode === v.id ? 'is-active' : ''}`}
              aria-pressed={viewMode === v.id}
              onClick={() => setViewMode(v.id)}
            >
              {v.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="viewer-fit-btn"
          onClick={() => setFitSignal((n) => n + 1)}
          aria-label="适应全部刀路"
          title="适应全部刀路"
        >
          <Maximize size={16} />
          <span>适应</span>
        </button>
      </div>

      <div className="layer-bar" role="group" aria-label="刀路显示图层">
        <button type="button" className={`layer-chip ${showRapid ? 'is-on' : ''}`} aria-pressed={showRapid} onClick={() => setShowRapid((v) => !v)}>
          <i className="dot dot-rapid" /> 快速移动
        </button>
        <button type="button" className={`layer-chip ${showFeed ? 'is-on' : ''}`} aria-pressed={showFeed} onClick={() => setShowFeed((v) => !v)}>
          <i className="dot dot-feed" /> 切削进给
        </button>
        <button type="button" className={`layer-chip ${showGrid ? 'is-on' : ''}`} aria-pressed={showGrid} onClick={() => setShowGrid((v) => !v)}>
          <i className="dot dot-grid" /> 网格
        </button>
        <span className="layer-file" title={docName}><Box size={13} /> {docName}</span>
      </div>

      <div className="path-scroll">
        <div className="transport-card">
          <div className="transport-row">
            <button
              type="button"
              className="play-btn"
              onClick={handlePlay}
              disabled={!moves.length || total <= 0}
              aria-label={playing ? '暂停回放' : '播放刀路'}
              title={playing ? '暂停' : '播放'}
            >
              {playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
            </button>
            <button type="button" className="icon-btn reset-btn" onClick={handleReset} aria-label="回到起点" title="回到起点" disabled={playhead <= 0}>
              <RotateCcw size={16} />
            </button>
            <input
              className="timeline"
              type="range"
              min={0}
              max={Math.max(total, 0.001)}
              step={0.01}
              value={Math.min(playhead, total)}
              onChange={(e) => setTime(Number(e.target.value))}
              aria-label="回放进度"
              style={{ '--progress': `${progressPct}%` } as CSSProperties}
              disabled={!moves.length || total <= 0}
            />
          </div>
          <div className="speed-bar" role="group" aria-label="回放速度控制">
            <div className="speed-bar-head">
              <span className="speed-label">回放速度</span>
              <strong className="speed-value">{speed}×{speed === 1 ? ' · 实时' : ''}</strong>
            </div>
            <div className="speed-bar-controls">
              <button
                type="button"
                className="speed-step-btn"
                onClick={() => changeSpeed(speedIndex - 1)}
                disabled={speedDisabled || speedIndex <= 0}
                aria-label="减慢回放速度"
                title="减慢速度"
              >
                −
              </button>
              <input
                className="speed-slider"
                type="range"
                min={0}
                max={SPEEDS.length - 1}
                step={1}
                value={speedIndex}
                onChange={(e) => changeSpeed(Number(e.target.value))}
                aria-label="回放速度"
                aria-valuetext={`${speed} 倍速`}
                style={{ '--speed-fill': `${speedFill}%` } as CSSProperties}
                disabled={speedDisabled}
              />
              <button
                type="button"
                className="speed-step-btn"
                onClick={() => changeSpeed(speedIndex + 1)}
                disabled={speedDisabled || speedIndex >= SPEEDS.length - 1}
                aria-label="加快回放速度"
                title="加快速度"
              >
                +
              </button>
            </div>
            <div className="speed-scale" aria-hidden="true"><span>慢 0.25×</span><span>快 200×</span></div>
          </div>
          <div className="transport-info">
            <div className="transport-time">
              <span>{formatClock(playhead)}</span>
              <i>/</i>
              <span className="muted">{formatClock(total)}</span>
            </div>
            <div className="current-block" title={currentMove?.block}>
              {currentMove ? (
                <>
                  <span className="block-line">L{currentMove.line}</span>
                  <span className="block-code">
                    {currentMove.block || `${currentMove.gcode} …`}
                  </span>
                </>
              ) : (
                <span className="block-ready">{moves.length ? '准备就绪 · 按播放开始回放' : '暂无可回放刀路'}</span>
              )}
            </div>
          </div>
          <div className="transport-foot">
            <span className="coord-readout" aria-label="当前刀具位置">
              <i>X</i> {currentPoint ? formatMm(currentPoint.x, 2) : '—'}
              <i>Y</i> {currentPoint ? formatMm(currentPoint.y, 2) : '—'}
              <i>Z</i> {currentPoint ? formatMm(currentPoint.z, 2) : '—'}
              <em>mm</em>
            </span>
            <span className="tool-readout">{currentMove ? `T${String(currentMove.tool).padStart(2, '0')} · ${currentMove.gcode}` : `共 ${stats.moveCount} 段`}</span>
          </div>
        </div>

        <div className="stat-grid">
          <StatCard label="切削长度" value={`${formatInt(Math.round(stats.cutLengthMm))} mm`} detail={`快速移动 ${formatInt(Math.round(stats.rapidLengthMm))} mm`} />
          <StatCard label="预计节拍" value={formatClock(stats.durationSec)} detail={`含 ${stats.cycleHoleCount} 个循环孔`} />
          <StatCard label="刀路段数" value={`${formatInt(stats.moveCount)} 段`} detail={`${stats.rapidMoveCount} 快移 · ${stats.cutMoveCount} 切削`} />
          <StatCard label="使用刀具" value={toolsLabel} detail={`${stats.tools.length || 0} 把刀 · ${stats.lineCount} 行程序`} />
        </div>

        {!moves.length && (
          <div className="empty-path-card">
            <span className="empty-path-icon"><Route size={22} /></span>
            <div className="empty-path-text">
              <strong>还没有可显示的刀路</strong>
              <p>输入或导入含 G0/G1/G2/G3 的程序段，这里会自动生成轨迹。</p>
            </div>
            <button type="button" className="btn btn-secondary btn-small" onClick={onGoToCode}>去编辑</button>
          </div>
        )}

        <DiagnosticsPanel diagnostics={diagnostics} onJumpToLine={onJumpToLine} />

        <p className="safety-note">
          <AlertTriangle size={14} /> 仅预览语法与几何，不模拟碰撞、夹具或残余材料。上机前请在数控系统上单段验证。
        </p>
      </div>
    </section>
  );
}
