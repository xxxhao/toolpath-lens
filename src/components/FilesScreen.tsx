import { useMemo, type CSSProperties } from 'react';
import {
  ChevronDown,
  Code2,
  Download,
  ExternalLink,
  FileCode,
  FilePlus2,
  HardDrive,
  Plus,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
} from 'lucide-react';
import { MACHINE_PROFILES, SAMPLES, detectDialect } from '../core';
import type { MachineId } from '../core/types';
import { formatDateTime } from '../lib/format';
import { machineUiName } from '../lib/machines';
import type { ProgramDoc } from '../lib/storage';

export const REPO_URL = 'https://github.com/xxxhao/toolpath-lens';

function profileOf(id: MachineId) {
  return MACHINE_PROFILES.find((p) => p.id === id) ?? MACHINE_PROFILES[0];
}

function countLines(code: string): number {
  if (!code) return 0;
  return code.replace(/\r\n?/g, '\n').split('\n').filter((line) => line.trim()).length;
}

interface FilesScreenProps {
  programs: ProgramDoc[];
  activeId: string | null;
  canInstall: boolean;
  isStandalone: boolean;
  onInstall: () => void;
  onOpenProgram: (id: string) => void;
  onDeleteProgram: (id: string) => void;
  onExportProgram: (id: string) => void;
  onNewProgram: () => void;
  onImportClick: () => void;
  onAddSample: (sampleId: string) => void;
}

export default function FilesScreen({
  programs,
  activeId,
  canInstall,
  isStandalone,
  onInstall,
  onOpenProgram,
  onDeleteProgram,
  onExportProgram,
  onNewProgram,
  onImportClick,
  onAddSample,
}: FilesScreenProps) {
  const reports = useMemo(
    () => programs.map((doc) => ({ doc, detection: detectDialect(doc.code) })),
    [programs],
  );
  const isiOS = typeof navigator !== 'undefined' && /iPad|iPhone|iPod/.test(navigator.userAgent);

  return (
    <section className="screen screen-files" aria-label="程序文件库">
      <div className="files-wrap">
        <header className="files-hero">
          <div className="files-hero-top">
            <div>
              <span className="eyebrow">LOCAL LIBRARY</span>
              <h2>程序文件</h2>
              <p>全部保存在这台设备，离线也能打开、编辑和模拟。</p>
            </div>
            <span className="local-pill"><HardDrive size={13} /> 本机存储</span>
          </div>
          <div className="files-actions">
            <button type="button" className="btn btn-ghost" onClick={onNewProgram}>
              <FilePlus2 size={17} /> 新建
            </button>
            <button type="button" className="btn btn-primary" onClick={onImportClick}>
              <Upload size={17} /> 导入程序
            </button>
          </div>
        </header>

        <section className="files-section" aria-label="我的程序">
          <div className="section-head">
            <h3>我的程序 <span>{programs.length}</span></h3>
            <span className="section-hint">点击卡片打开</span>
          </div>
          {reports.length === 0 ? (
            <div className="empty-library">
              <span className="empty-library-icon"><FileCode size={22} /></span>
              <strong>程序库还是空的</strong>
              <p>新建一个空白程序、导入 .nc 文件，或从下方示例模板开始。</p>
            </div>
          ) : (
            <div className="program-list" role="list">
              {reports.map(({ doc, detection }) => {
                const profile = profileOf(detection.id);
                const active = doc.id === activeId;
                return (
                  <article
                    key={doc.id}
                    role="listitem"
                    className={`program-card ${active ? 'is-active' : ''}`}
                    style={{ '--accent': profile.accent } as CSSProperties}
                  >
                    <button type="button" className="program-main" onClick={() => onOpenProgram(doc.id)} title={`打开 ${doc.name}`}>
                      <span className="program-tile"><FileCode size={20} /></span>
                      <span className="program-info">
                        <span className="program-name-row">
                          <span className="program-name">{doc.name}</span>
                          {active && <span className="current-badge">当前</span>}
                        </span>
                        <span className="program-meta">
                          <i className="dot" /> {machineUiName(profile.id)} · {countLines(doc.code)} 行
                          {doc.machine === 'auto' && detection.confidence >= 0.75 ? ' · 自动' : ''}
                        </span>
                        <span className="program-time">更新于 {formatDateTime(doc.updatedAt)}</span>
                      </span>
                    </button>
                    <div className="program-actions">
                      <button type="button" className="icon-btn" onClick={() => onExportProgram(doc.id)} aria-label={`导出 ${doc.name}`} title="导出 .nc">
                        <Download size={17} />
                      </button>
                      <button type="button" className="icon-btn is-danger" onClick={() => onDeleteProgram(doc.id)} aria-label={`删除 ${doc.name}`} title="删除">
                        <Trash2 size={17} />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <section className="files-section" aria-label="示例模板">
          <div className="section-head">
            <h3>示例模板 <span>{SAMPLES.length}</span></h3>
            <span className="section-hint">四种系统 · 可离线运行</span>
          </div>
          <div className="sample-scroller">
            {SAMPLES.map((sample) => {
              const profile = profileOf(sample.machine);
              return (
                <article
                  key={sample.id}
                  className="sample-card"
                  style={{ '--accent': profile.accent } as CSSProperties}
                >
                  <div className="sample-top">
                    <span className="sample-machine">{machineUiName(profile.id)}</span>
                    <span className="sample-lines">{countLines(sample.code)} 行</span>
                  </div>
                  <h4>{sample.name}</h4>
                  <p>{sample.description}</p>
                  <div className="sample-foot">
                    <span className="sample-profile">{profile.family}</span>
                    <button type="button" className="btn btn-secondary btn-small" onClick={() => onAddSample(sample.id)}>
                      <Plus size={15} /> 添加模板
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        <section className="install-card" aria-label="安装到主屏">
          <div className="install-icon"><Smartphone size={22} /></div>
          <div className="install-text">
            <h3>{isStandalone ? '已作为独立应用运行' : '安装到手机主屏'}</h3>
            <p>
              {isStandalone
                ? '当前已是全屏模式，离线缓存可用。'
                : canInstall
                  ? '安装后全屏启动，断网也能拍照识别与回放刀路。'
                  : isiOS
                    ? '在 Safari 点「分享」→「添加到主屏幕」。首次安装需要联网加载页面与 OCR 模型。'
                    : '在浏览器菜单选择「安装应用」或「添加到主屏幕」。首次安装需要联网加载页面与 OCR 模型。'}
            </p>
          </div>
          {!isStandalone && canInstall && (
            <button type="button" className="btn btn-secondary btn-small install-btn" onClick={onInstall}>
              立即安装
            </button>
          )}
        </section>

        <div className="info-grid">
          <div className="info-tile">
            <span className="info-tile-icon is-ok"><ShieldCheck size={18} /></span>
            <strong>本地优先，无云端 AI</strong>
            <p>OCR 模型随应用离线缓存。图片和程序不会上传，也没有遥测。</p>
          </div>
          <div className="info-tile">
            <span className="info-tile-icon is-code"><Code2 size={18} /></span>
            <strong>四种常用系统方言</strong>
            <p>Fanuc、Mazak EIA/ISO、Okuma OSP、Brother；Mazatrol 会话编程暂不在范围内。</p>
          </div>
        </div>

        <details className="scope-details">
          <summary><span><ShieldCheck size={15} /> 支持范围与安全说明</span><ChevronDown size={15} /></summary>
          <ul>
            <li>支持 G0/G1/G2/G3、G17–G19、G20/G21、G90/G91、G28/G30/G53、G54–G59、G52、G40–G43、G80–G89 常用固定循环、G98/G99、M98/M99 子程序及 Okuma CALL/RTS。</li>
            <li>不模拟碰撞、夹具、残余材料、完整宏程序、车削、多通道或刀补轮廓偏置；复杂宏与 OEM 专用循环只给出诊断。</li>
            <li>本工具用于学习、沟通和快速预检，不能替代数控系统仿真；上机前请核对刀具、坐标系并在机床上单段验证。</li>
            <li>独立开源项目，不隶属于 CIMCO；G 代码识别结果为辅助输入，拍照后请在编辑器中逐行校对。</li>
          </ul>
        </details>

        <footer className="files-footer">
          <span>刀路速览 Toolpath Lens · v0.1.0 · MIT</span>
          <a href={REPO_URL} target="_blank" rel="noreferrer noopener">
            开源仓库 <ExternalLink size={13} />
          </a>
        </footer>
      </div>
    </section>
  );
}
