import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Check, ChevronDown, Gauge, RotateCcw, ShieldCheck, Sparkles, X } from 'lucide-react';
import { MACHINE_PROFILES } from '../core';
import type { MachineId, MachineSelection, OffsetKey, SimulationResult, WorkOffsetMap } from '../core/types';
import { machineUiName } from '../lib/machines';
import type { ProgramDoc } from '../lib/storage';

const OFFSET_KEYS: OffsetKey[] = ['G54', 'G55', 'G56', 'G57', 'G58', 'G59'];

type OffsetDraft = Record<OffsetKey, { x: string; y: string; z: string }>;

function toDraft(offsets: WorkOffsetMap): OffsetDraft {
  const out = {} as OffsetDraft;
  for (const key of OFFSET_KEYS) {
    const v = offsets[key];
    out[key] = {
      x: v && v.x ? String(v.x) : '',
      y: v && v.y ? String(v.y) : '',
      z: v && v.z ? String(v.z) : '',
    };
  }
  return out;
}

function emptyDraft(): OffsetDraft {
  return toDraft({});
}

function draftToOffsets(draft: OffsetDraft): WorkOffsetMap {
  const num = (raw: string) => {
    const n = Number(raw);
    return Number.isFinite(n) ? n : 0;
  };
  const out: WorkOffsetMap = {};
  for (const key of OFFSET_KEYS) {
    const d = draft[key];
    const x = num(d.x);
    const y = num(d.y);
    const z = num(d.z);
    if (x || y || z) out[key] = { x, y, z };
  }
  return out;
}

interface SettingsSheetProps {
  open: boolean;
  doc: ProgramDoc;
  result: SimulationResult;
  onClose: () => void;
  onChange: (patch: { machine?: MachineSelection; offsets?: WorkOffsetMap }) => void;
}

export default function SettingsSheet({ open, doc, result, onClose, onChange }: SettingsSheetProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [drafts, setDrafts] = useState<OffsetDraft>(() => toDraft(doc.offsets));
  const [offsetsOpen, setOffsetsOpen] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    setDrafts(toDraft(doc.offsets));
    setOffsetsOpen(OFFSET_KEYS.some((key) => {
      const v = doc.offsets[key];
      return Boolean(v && (v.x || v.y || v.z));
    }));
    const timer = window.setTimeout(() => dialogRef.current?.focus(), 40);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
    // Only re-initialize when the sheet opens or the document changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, doc.id]);

  const activeProfile = useMemo(() => {
    const id: MachineId = doc.machine === 'auto' ? result.machine : doc.machine;
    return MACHINE_PROFILES.find((p) => p.id === id) ?? MACHINE_PROFILES[0];
  }, [doc.machine, result.machine]);

  if (!open) return null;

  const hasOffsets = Object.values(drafts).some((d) => d.x.trim() !== '' || d.y.trim() !== '' || d.z.trim() !== '');

  const updateDraft = (key: OffsetKey, axis: 'x' | 'y' | 'z', value: string) => {
    const clean = value.replace(/[^0-9.+-]/g, '');
    const next: OffsetDraft = { ...drafts, [key]: { ...drafts[key], [axis]: clean } };
    setDrafts(next);
    onChange({ offsets: draftToOffsets(next) });
  };

  const resetOffsets = () => {
    setDrafts(emptyDraft());
    onChange({ offsets: {} });
  };

  const chooseMachine = (machine: MachineSelection) => onChange({ machine });

  const autoEvidence = result.detection.evidence.slice(0, 3).join(' · ');

  return (
    <div className="sheet-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        className="sheet-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        tabIndex={-1}
        ref={dialogRef}
      >
        <div className="sheet-grab" aria-hidden="true" />
        <header className="sheet-head">
          <div>
            <span className="eyebrow">MACHINE &amp; WORK OFFSET</span>
            <h2 id="settings-title">机床与坐标系</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭设置"><X size={19} /></button>
        </header>

        <div className="sheet-scroll">
          <p className="sheet-lead">选择解析所用的机床方言。自动模式会依据程序头与指令特征判断，手动选择可覆盖判断结果。</p>

          <div className="machine-options" role="radiogroup" aria-label="数控系统">
            <button
              type="button"
              role="radio"
              aria-checked={doc.machine === 'auto'}
              className={`machine-option is-auto ${doc.machine === 'auto' ? 'is-selected' : ''}`}
              style={{ '--accent': '#35e0c4' } as CSSProperties}
              onClick={() => chooseMachine('auto')}
            >
              <span className="machine-opt-icon"><Sparkles size={18} /></span>
              <span className="machine-opt-text">
                <strong>自动识别 <em>推荐</em></strong>
                <small>按程序特征自动匹配四种控制系统</small>
              </span>
              <span className="machine-radio" aria-hidden="true">{doc.machine === 'auto' && <Check size={13} strokeWidth={3} />}</span>
            </button>

            {MACHINE_PROFILES.map((profile) => {
              const selected = doc.machine === profile.id;
              return (
                <button
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  key={profile.id}
                  className={`machine-option ${selected ? 'is-selected' : ''}`}
                  style={{ '--accent': profile.accent } as CSSProperties}
                  onClick={() => chooseMachine(profile.id)}
                >
                  <span className="machine-opt-icon"><Gauge size={18} /></span>
                  <span className="machine-opt-text">
                    <strong>{machineUiName(profile.id)}<span className="machine-opt-family">{profile.family}</span></strong>
                    <small>{profile.notes}</small>
                  </span>
                  <span className="machine-radio" aria-hidden="true">{selected && <Check size={13} strokeWidth={3} />}</span>
                </button>
              );
            })}
          </div>

          <div className="machine-detail" style={{ '--accent': activeProfile?.accent ?? '#35e0c4' } as CSSProperties}>
            <div className="machine-detail-head">
              <div>
                <span className="machine-detail-label">{doc.machine === 'auto' ? '自动识别结果' : '当前解析方言'}</span>
                <strong>{activeProfile?.name ?? '—'}</strong>
              </div>
              {doc.machine === 'auto' && (
                <span className="confidence">{Math.round((result.detection.confidence || 0) * 100)}%</span>
              )}
            </div>
            {doc.machine === 'auto' && (
              <p className="machine-evidence">{autoEvidence || '未发现明显特征，暂按默认子集解析。'}</p>
            )}
            {activeProfile && (
              <details className="profile-details">
                <summary>查看该方言的覆盖范围 <ChevronDown size={14} /></summary>
                <div className="profile-columns">
                  <div>
                    <span>已支持</span>
                    <ul>{activeProfile.supported.map((s) => <li key={s}>{s}</li>)}</ul>
                  </div>
                  <div>
                    <span>未覆盖 / 仅警告</span>
                    <ul>{activeProfile.unsupported.map((s) => <li key={s}>{s}</li>)}</ul>
                  </div>
                </div>
              </details>
            )}
          </div>

          <details className="offset-details" open={offsetsOpen} onToggle={(e) => setOffsetsOpen(e.currentTarget.open)}>
            <summary>
              <span><ShieldCheck size={16} /> 工件坐标偏置 <small>G54–G59</small></span>
              <em>{hasOffsets ? '已设置' : '全部为 0'} <ChevronDown size={14} /></em>
            </summary>
            <div className="offset-body">
              <p>仅在程序使用 G53 / G28 或切换坐标系时影响刀路。默认按工件坐标预览，偏置全为 0。</p>
              <div className="offset-grid" role="group" aria-label="工件坐标偏置，单位毫米">
                <div className="offset-row offset-row-head" aria-hidden="true">
                  <span>坐标</span><span>X</span><span>Y</span><span>Z</span>
                </div>
                {OFFSET_KEYS.map((key) => (
                  <div className="offset-row" key={key}>
                    <span className="offset-key">{key}</span>
                    {(['x', 'y', 'z'] as const).map((axis) => (
                      <label key={axis} className="offset-field">
                        <span className="sr-only">{key} {axis.toUpperCase()}</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          autoComplete="off"
                          spellCheck={false}
                          placeholder="0"
                          value={drafts[key][axis]}
                          onChange={(e) => updateDraft(key, axis, e.target.value)}
                        />
                      </label>
                    ))}
                  </div>
                ))}
              </div>
              <div className="offset-foot">
                <span>单位：mm · 不写回机床参数</span>
                <button type="button" className="text-btn" onClick={resetOffsets} disabled={!hasOffsets}>
                  <RotateCcw size={13} /> 清零
                </button>
              </div>
            </div>
          </details>

          <p className="sheet-footnote">刀路按所选子集估算，不会连接或写入任何机床。</p>
        </div>

        <footer className="sheet-footer">
          <button type="button" className="btn btn-primary btn-block" onClick={onClose}>完成</button>
        </footer>
      </div>
    </div>
  );
}
