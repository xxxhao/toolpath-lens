import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CloudOff,
  Code2,
  Download,
  FilePlus2,
  FolderOpen,
  Play,
  Route,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { MACHINE_PROFILES, SAMPLES, simulateProgram } from './core';
import type { SimulationResult, WorkOffsetMap } from './core/types';
import { machineUiName } from './lib/machines';
import { getNativeBridge } from './lib/native';
import CodeEditor, { type CodeEditorHandle } from './components/CodeEditor';
import FilesScreen from './components/FilesScreen';
import InstallSheet from './components/InstallSheet';
import OcrScreen from './components/OcrScreen';
import PathScreen from './components/PathScreen';
import SettingsSheet from './components/SettingsSheet';
import {
  createProgram,
  createSampleProgram,
  ensureNcName,
  loadWorkspace,
  readTextFile,
  saveWorkspace,
  uniqueProgramName,
  type ProgramDoc,
} from './lib/storage';

type Tab = 'code' | 'path' | 'ocr' | 'files';
type ToastTone = 'info' | 'ok' | 'warn';

interface ToastState {
  id: number;
  message: string;
  tone: ToastTone;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const EMPTY_OFFSETS: WorkOffsetMap = {};
const TAB_IDS: Tab[] = ['code', 'path', 'ocr', 'files'];
const BLANK_TEMPLATE = [
  '%',
  'O0001 (NEW PROGRAM)',
  'G21 G17 G40 G49 G80 G90',
  'G54 G00 X0. Y0. Z20.',
  'M30',
  '%',
  '',
].join('\n');

const NAV_ITEMS: Array<{ id: Tab; label: string; icon: typeof Code2 }> = [
  { id: 'code', label: '程序', icon: Code2 },
  { id: 'path', label: '刀路', icon: Route },
  { id: 'ocr', label: '识图', icon: Camera },
  { id: 'files', label: '文件', icon: FolderOpen },
];

const asset = (path: string) => `${import.meta.env.BASE_URL}${path.replace(/^\/+/, '')}`;

function installLink(): string {
  try {
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return window.location.href;
  }
}

function initialTab(): Tab {
  try {
    const param = new URLSearchParams(window.location.search).get('tab') as Tab | null;
    return param && TAB_IDS.includes(param) ? param : 'code';
  } catch {
    return 'code';
  }
}

function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  const media = window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return media || iosStandalone;
}

function useSimulationCode(doc: ProgramDoc | null): string {
  const docId = doc?.id;
  const code = doc?.code ?? '';
  const [debounced, setDebounced] = useState<{ id: string; code: string } | null>(doc ? { id: doc.id, code: doc.code } : null);

  useEffect(() => {
    if (!docId) {
      setDebounced(null);
      return undefined;
    }
    if (debounced?.id !== docId) {
      setDebounced({ id: docId, code });
      return undefined;
    }
    const timer = window.setTimeout(() => setDebounced({ id: docId, code }), 170);
    return () => window.clearTimeout(timer);
    // Only react to the program id/code; debounced.id is read to detect document switches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, code]);

  return docId && debounced?.id === docId ? debounced.code : code;
}

function ConfirmDialog({ doc, onCancel, onConfirm }: { doc: ProgramDoc; onCancel: () => void; onConfirm: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  return (
    <div className="sheet-backdrop confirm-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-desc">
        <span className="confirm-icon"><Trash2 size={22} /></span>
        <h2 id="confirm-title">删除这个程序？</h2>
        <p id="confirm-desc"><strong>{doc.name}</strong> 会从本机程序库移除，此操作无法撤销。</p>
        <div className="confirm-actions">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>取消</button>
          <button type="button" className="btn btn-danger" onClick={onConfirm}>确认删除</button>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [boot] = useState(() => loadWorkspace());
  const [programs, setPrograms] = useState<ProgramDoc[]>(boot.programs);
  const [activeId, setActiveId] = useState<string | null>(boot.activeId);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [installSheetOpen, setInstallSheetOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [standalone, setStandalone] = useState(isStandaloneMode);
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const editorRef = useRef<CodeEditorHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const storageWarnedRef = useRef(false);
  const nativeBridge = useMemo(() => getNativeBridge(), []);

  const showToast = useCallback((message: string, tone: ToastTone = 'info') => {
    setToast({ id: Date.now(), message, tone });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
  }, []);

  const activeDoc = useMemo(() => programs.find((p) => p.id === activeId) ?? null, [programs, activeId]);
  const activeDocId = activeDoc?.id ?? null;
  const simCode = useSimulationCode(activeDoc);
  const activeMachine = activeDoc?.machine ?? 'auto';
  const activeOffsets = activeDoc?.offsets ?? EMPTY_OFFSETS;

  const simulation: SimulationResult | null = useMemo(() => {
    if (!activeDoc) return null;
    return simulateProgram(simCode, { machine: activeMachine, offsets: activeOffsets });
  }, [activeDoc, simCode, activeMachine, activeOffsets]);

  const activeProfile = useMemo(() => {
    if (!simulation) return null;
    return MACHINE_PROFILES.find((p) => p.id === simulation.machine) ?? MACHINE_PROFILES[0];
  }, [simulation]);

  const diagCounts = useMemo(() => {
    if (!simulation) return { errors: 0, warnings: 0, infos: 0 };
    let errors = 0;
    let warnings = 0;
    let infos = 0;
    for (const d of simulation.diagnostics) {
      if (d.severity === 'error') errors += 1;
      else if (d.severity === 'warning') warnings += 1;
      else infos += 1;
    }
    return { errors, warnings, infos };
  }, [simulation]);

  useEffect(() => {
    setSaveState('saving');
    const timer = window.setTimeout(() => {
      const ok = saveWorkspace({ v: 1, activeId, programs });
      setSaveState(ok ? 'saved' : 'error');
      if (!ok && !storageWarnedRef.current) {
        storageWarnedRef.current = true;
        showToast('本机存储空间不足，未能自动保存', 'warn');
      }
    }, 260);
    return () => window.clearTimeout(timer);
  }, [programs, activeId, showToast]);

  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      if (tab === 'code') url.searchParams.delete('tab');
      else url.searchParams.set('tab', tab);
      window.history.replaceState(null, '', url.toString());
    } catch {
      // URL 同步失败不影响应用。
    }
  }, [tab]);

  useEffect(() => {
    const onInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setDeferredPrompt(null);
      setStandalone(true);
      setInstallSheetOpen(false);
      showToast('已安装到主屏，可从主屏幕直接启动', 'ok');
    };
    const media = window.matchMedia('(display-mode: standalone)');
    const onMedia = (e: MediaQueryListEvent) => setStandalone(e.matches);
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('beforeinstallprompt', onInstallPrompt);
    window.addEventListener('appinstalled', onInstalled);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    media.addEventListener?.('change', onMedia);
    return () => {
      window.removeEventListener('beforeinstallprompt', onInstallPrompt);
      window.removeEventListener('appinstalled', onInstalled);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      media.removeEventListener?.('change', onMedia);
    };
  }, [showToast]);

  const updateActive = useCallback((patch: Partial<ProgramDoc>) => {
    if (!activeDocId) return;
    setPrograms((prev) => prev.map((p) => (p.id === activeDocId ? { ...p, ...patch, updatedAt: Date.now() } : p)));
  }, [activeDocId]);

  const handleCodeChange = useCallback((code: string) => {
    if (!activeDocId) return;
    setPrograms((prev) => prev.map((p) => (p.id === activeDocId ? { ...p, code, updatedAt: Date.now() } : p)));
  }, [activeDocId]);

  const handleRename = (value: string) => {
    updateActive({ name: value.replace(/[\r\n]/g, '') });
  };

  const handleRenameBlur = () => {
    if (!activeDoc) return;
    const finalName = uniqueProgramName(activeDoc.name, programs.filter((p) => p.id !== activeDoc.id));
    if (finalName !== activeDoc.name) updateActive({ name: finalName });
  };

  const handleSettingsChange = (patch: { machine?: ProgramDoc['machine']; offsets?: WorkOffsetMap }) => {
    updateActive(patch);
  };

  const handleNewProgram = () => {
    const doc = createProgram({
      name: uniqueProgramName('未命名程序.nc', programs),
      code: BLANK_TEMPLATE,
      machine: 'auto',
      origin: 'new',
    });
    setPrograms((prev) => [...prev, doc]);
    setActiveId(doc.id);
    setTab('code');
    showToast('已新建空白程序', 'ok');
  };

  const handleImportClick = () => fileInputRef.current?.click();

  const handleFileInput = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      showToast('文件超过 5 MB，未导入', 'warn');
      return;
    }
    try {
      const text = await readTextFile(file);
      if (!text.trim()) {
        showToast('文件内容为空，未导入', 'warn');
        return;
      }
      const doc = createProgram({
        name: uniqueProgramName(file.name, programs),
        code: text,
        machine: 'auto',
        origin: 'import',
      });
      setPrograms((prev) => [...prev, doc]);
      setActiveId(doc.id);
      setTab('code');
      showToast(`已导入 ${file.name}`, 'ok');
    } catch {
      showToast('读取文件失败，请重试', 'warn');
    }
  };

  const handleExportProgram = (id: string) => {
    const doc = programs.find((p) => p.id === id);
    if (!doc) return;
    const fileName = ensureNcName(doc.name);
    if (nativeBridge) {
      try {
        const message = nativeBridge.saveTextFile(fileName, doc.code);
        showToast(message || `已导出 ${fileName}`, 'ok');
      } catch {
        showToast('导出失败，请重试', 'warn');
      }
      return;
    }
    try {
      const blob = new Blob([doc.code], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      showToast(`已导出 ${fileName}`, 'ok');
    } catch {
      showToast('导出失败，请检查浏览器下载权限', 'warn');
    }
  };

  const handleAddSample = (sampleId: string) => {
    const sample = SAMPLES.find((s) => s.id === sampleId);
    if (!sample) return;
    const doc = createSampleProgram(sample, programs);
    setPrograms((prev) => [...prev, doc]);
    setActiveId(doc.id);
    setTab('code');
    showToast(`已添加模板：${sample.name}`, 'ok');
  };

  const handleOpenProgram = (id: string) => {
    setActiveId(id);
    setTab('code');
  };

  const handleOcrApply = ({ code }: { code: string; confidence?: number }) => {
    if (!code.trim()) {
      showToast('没有可导入的识别结果', 'warn');
      return;
    }
    const now = Date.now();
    const stamp = new Intl.DateTimeFormat('zh-CN', {
      month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(new Date(now)).replace(/[^\d]/g, '');
    const doc = createProgram({
      name: uniqueProgramName(`拍照识别-${stamp}.nc`, programs),
      code,
      machine: 'auto',
      origin: 'ocr',
      now,
    });
    setPrograms((prev) => [...prev, doc]);
    setActiveId(doc.id);
    setTab('path');
    showToast('识别结果已导入，正在检查刀路', 'ok');
  };

  const handleConfirmDelete = () => {
    if (!confirmDeleteId) return;
    const remaining = programs.filter((p) => p.id !== confirmDeleteId);
    setPrograms(remaining);
    if (activeId === confirmDeleteId) setActiveId(remaining[0]?.id ?? null);
    setConfirmDeleteId(null);
    showToast('程序已从本机移除', 'info');
  };

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      setDeferredPrompt(null);
      if (choice.outcome === 'accepted') {
        setInstallSheetOpen(false);
        showToast('已接受安装，请查看主屏幕', 'ok');
      } else {
        showToast('已取消安装，可按步骤手动添加到主屏幕', 'info');
      }
    } catch {
      setDeferredPrompt(null);
      showToast('无法调起安装，请按步骤手动添加到主屏幕', 'warn');
    }
  };

  const jumpToLine = (line: number) => {
    setTab('code');
    window.requestAnimationFrame(() => {
      editorRef.current?.goToLine(line, window.innerWidth >= 1080);
    });
  };

  const goToCode = () => {
    setTab('code');
    window.requestAnimationFrame(() => editorRef.current?.focus());
  };

  const confirmDoc = confirmDeleteId ? programs.find((p) => p.id === confirmDeleteId) ?? null : null;

  return (
    <div className="app" data-tab={tab}>
      <header className="topbar">
        <div className="brand">
          <img className="brand-mark" src={asset('icons/favicon.svg')} alt="" width={36} height={36} />
          <div className="brand-text">
            <span className="brand-name">刀路速览</span>
            <span className="brand-sub">TOOLPATH LENS</span>
          </div>
        </div>

        <div className="topbar-center" aria-hidden="true">
          {activeDoc && (
            <>
              <span className="topbar-crumb">工作台</span>
              <i>/</i>
              <span className="topbar-doc">{activeDoc.name}</span>
            </>
          )}
        </div>

        <div className="topbar-actions">
          {activeDoc && simulation && activeProfile && (
            <button
              type="button"
              className="machine-pill"
              style={{ '--accent': activeProfile.accent } as React.CSSProperties}
              onClick={() => setSettingsOpen(true)}
              aria-label={`机床设置：${machineUiName(activeProfile.id)}，${activeDoc.machine === 'auto' ? '自动识别' : '手动选择'}`}
            >
              <i className="machine-dot" />
              <span className="machine-pill-text">
                <b>{machineUiName(activeProfile.id)}</b>
                <small>{activeDoc.machine === 'auto' ? '自动识别' : '手动选择'}</small>
              </span>
              <ChevronDown size={14} />
            </button>
          )}
          {!standalone && !nativeBridge && (
            <button
              type="button"
              className="install-pill"
              onClick={() => setInstallSheetOpen(true)}
              aria-label="安装刀路速览 App"
              title="安装到手机"
            >
              <Download size={14} />
              <span className="install-pill-short">安装</span>
              <span className="install-pill-full">安装 App</span>
            </button>
          )}
          <span className={`offline-pill ${online ? '' : 'is-offline'}`} title="OCR、解析与数据都在本机运行">
            <CloudOff size={14} />
            <span>{online ? '本地运行' : '离线可用'}</span>
          </span>
        </div>
      </header>

      <main className="app-main">
        <div className="workspace">
          {activeDoc && simulation && activeProfile ? (
            <>
              <section className="screen screen-code" aria-label="程序编辑器">
                <div className="doc-header">
                  <div className="doc-title-wrap">
                    <span className="eyebrow">PROGRAM EDITOR</span>
                    <input
                      className="doc-title-input"
                      value={activeDoc.name}
                      onChange={(e) => handleRename(e.target.value)}
                      onBlur={handleRenameBlur}
                      aria-label="程序名称"
                      spellCheck={false}
                      autoComplete="off"
                    />
                  </div>
                  <div className="doc-actions">
                    <button type="button" className="icon-btn" onClick={handleImportClick} aria-label="导入程序文件" title="导入程序"><Upload size={18} /></button>
                    <button type="button" className="icon-btn" onClick={() => handleExportProgram(activeDoc.id)} aria-label="导出程序文件" title="导出 .nc"><Download size={18} /></button>
                    <button type="button" className="btn btn-primary btn-run" onClick={() => setTab('path')}>
                      <Play size={16} fill="currentColor" /> <span>模拟</span>
                    </button>
                  </div>
                </div>

                <div className="editor-status-row">
                  <span className="dialect-chip" style={{ '--accent': activeProfile.accent } as React.CSSProperties}>
                    <i /> {machineUiName(activeProfile.id)}
                    <small>{activeDoc.machine === 'auto' ? '自动' : '手动'}</small>
                  </span>
                  {diagCounts.errors || diagCounts.warnings ? (
                    <button type="button" className={`status-diag has-issue ${diagCounts.errors > 0 ? 'has-error' : ''}`} onClick={() => setTab('path')}>
                      {diagCounts.errors > 0 ? <CircleAlert size={14} /> : <AlertTriangle size={14} />}
                      {diagCounts.errors > 0 ? `${diagCounts.errors} 个错误` : `${diagCounts.warnings} 个提醒`}
                    </button>
                  ) : (
                    <span className="status-ok"><CircleCheck size={14} /> 语法检查通过</span>
                  )}
                  <span className={`save-status is-${saveState}`}>
                    {saveState === 'saved' ? <Check size={13} /> : saveState === 'saving' ? <span className="tiny-spinner" /> : <AlertTriangle size={13} />}
                    {saveState === 'saved' ? '已保存' : saveState === 'saving' ? '保存中' : '未保存'}
                  </span>
                </div>

                <div className="editor-card">
                  <CodeEditor ref={editorRef} value={activeDoc.code} onChange={handleCodeChange} />
                </div>

                <div className="editor-foot">
                  <span><b>G 代码</b> · UTF-8 · {simulation.stats.lineCount} 行 · 本地草稿</span>
                  <button type="button" className="text-btn" onClick={() => setTab('path')}>查看刀路与诊断 <ArrowRight size={14} /></button>
                </div>
              </section>

              <PathScreen
                result={simulation}
                docName={activeDoc.name}
                onJumpToLine={jumpToLine}
                onGoToCode={goToCode}
              />
            </>
          ) : (
            <div className="workspace-empty">
              <span className="empty-mark"><FolderOpen size={28} /></span>
              <span className="eyebrow">NO PROGRAM OPEN</span>
              <h2>打开一个程序开始</h2>
              <p>新建空白程序、导入 .nc 文件，或者从示例模板开始。所有内容都会保存在这台设备。</p>
              <div className="empty-actions">
                <button type="button" className="btn btn-primary" onClick={handleNewProgram}><FilePlus2 size={17} /> 新建程序</button>
                <button type="button" className="btn btn-secondary" onClick={handleImportClick}><Upload size={17} /> 导入文件</button>
              </div>
            </div>
          )}
        </div>

        <OcrScreen onApply={handleOcrApply} onNotify={showToast} />

        <FilesScreen
          programs={programs}
          activeId={activeId}
          canInstall={Boolean(deferredPrompt)}
          isStandalone={standalone}
          nativeApp={Boolean(nativeBridge)}
          onInstall={() => setInstallSheetOpen(true)}
          onOpenProgram={handleOpenProgram}
          onDeleteProgram={(id) => setConfirmDeleteId(id)}
          onExportProgram={handleExportProgram}
          onNewProgram={handleNewProgram}
          onImportClick={handleImportClick}
          onAddSample={handleAddSample}
        />
      </main>

      <nav className="bottom-nav" aria-label="主导航">
        <div className="nav-label">工作台</div>
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${active ? 'is-active' : ''} ${item.id === 'ocr' ? 'is-camera' : ''}`}
              onClick={() => setTab(item.id)}
              aria-current={active ? 'page' : undefined}
              aria-label={item.label}
            >
              <span className="nav-icon">
                <Icon size={21} strokeWidth={active ? 2.3 : 1.8} />
                {item.id === 'path' && diagCounts.errors > 0 && <i className="nav-badge">{diagCounts.errors > 9 ? '9+' : diagCounts.errors}</i>}
              </span>
              <span className="nav-text">{item.label}</span>
            </button>
          );
        })}
        <div className="side-foot">
          <div className="side-card">
            <ShieldCheck size={17} />
            <div>
              <strong>离线引擎就绪</strong>
              <span>OCR 与刀路仅在本机运行</span>
            </div>
          </div>
          <span className="side-version">Toolpath Lens v0.1.0 · MIT</span>
        </div>
      </nav>

      <input
        ref={fileInputRef}
        className="sr-only"
        type="file"
        accept=".nc,.txt,.cnc,.mpf,.eia,.min,.tap,.gcode,.h,.pim,text/plain"
        tabIndex={-1}
        onChange={handleFileInput}
        aria-hidden="true"
      />

      {settingsOpen && activeDoc && simulation
        ? <SettingsSheet open={settingsOpen} doc={activeDoc} result={simulation} onClose={() => setSettingsOpen(false)} onChange={handleSettingsChange} />
        : null}
      {installSheetOpen && !standalone && !nativeBridge
        ? (
          <InstallSheet
            canInstall={Boolean(deferredPrompt)}
            standalone={standalone}
            installUrl={installLink()}
            onClose={() => setInstallSheetOpen(false)}
            onInstall={handleInstall}
            onNotify={showToast}
          />
        )
        : null}
      {confirmDoc
        ? <ConfirmDialog doc={confirmDoc} onCancel={() => setConfirmDeleteId(null)} onConfirm={handleConfirmDelete} />
        : null}

      <div className={`toast ${toast ? 'is-visible' : ''} ${toast ? `is-${toast.tone}` : ''}`} role="status" aria-live="polite">
        {toast && (
          <>
            {toast.tone === 'ok' ? <CircleCheck size={17} /> : toast.tone === 'warn' ? <AlertTriangle size={17} /> : <ShieldCheck size={17} />}
            <span>{toast.message}</span>
          </>
        )}
      </div>

    </div>
  );
}
