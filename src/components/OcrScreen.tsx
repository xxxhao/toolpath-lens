import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CircleCheck,
  Eye,
  Images,
  Info,
  RefreshCw,
  RotateCw,
  Route,
  ScanLine,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { isAbortError, recognizeGcode, type RecognizeOptions } from '../ocr/recognizer';
import type { OcrProgress, OcrResult } from '../ocr/types';
import './ocrScreen.css';

type Phase = 'idle' | 'recognizing' | 'done' | 'error';
type InvertMode = 'auto' | 'on' | 'off';

interface EnhanceState {
  deskew: boolean;
  threshold: boolean;
  invert: InvertMode;
  rotate: number;
}

interface OcrScreenProps {
  onApply: (payload: { code: string; confidence?: number }) => void;
  onNotify: (message: string, tone?: 'info' | 'ok' | 'warn') => void;
}

const DEFAULT_ENHANCE: EnhanceState = { deskew: true, threshold: false, invert: 'auto', rotate: 0 };
const STEPS = ['预处理', '文字识别', '清洗校对'];

const invertLabel: Record<InvertMode, string> = { auto: '自动', on: '开启', off: '关闭' };

const asset = (path: string) => `${import.meta.env.BASE_URL}${path.replace(/^\/+/, '')}`;

function stageIndex(progress: OcrProgress): number {
  if (progress.stage === 'preprocess') return 0;
  if (progress.stage === 'loading' || progress.stage === 'recognizing') return 1;
  return 2;
}

export default function OcrScreen({ onApply, onNotify }: OcrScreenProps) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [file, setFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState('');
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [enhancedUrl, setEnhancedUrl] = useState<string | null>(null);
  const [previewEnhanced, setPreviewEnhanced] = useState(false);
  const [result, setResult] = useState<OcrResult | null>(null);
  const [editedCode, setEditedCode] = useState('');
  const [progress, setProgress] = useState<OcrProgress>({ stage: 'preprocess', percent: 0, message: '准备识别' });
  const [error, setError] = useState<string | null>(null);
  const [enhance, setEnhance] = useState<EnhanceState>(DEFAULT_ENHANCE);
  const [lastRunKey, setLastRunKey] = useState<string | null>(null);
  const [sampleLoading, setSampleLoading] = useState(false);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);
  const sourceUrlRef = useRef<string | null>(null);

  useEffect(() => () => {
    abortRef.current?.abort();
    if (sourceUrlRef.current) URL.revokeObjectURL(sourceUrlRef.current);
  }, []);

  const configKey = JSON.stringify(enhance);
  const dirty = lastRunKey !== null && configKey !== lastRunKey;
  const linesCount = useMemo(() => editedCode.split('\n').filter((line) => line.trim()).length, [editedCode]);

  const updateEnhance = (patch: Partial<EnhanceState>) => {
    setEnhance((prev) => ({ ...prev, ...patch }));
    setPreviewEnhanced(false);
  };

  const runRecognition = async (source: Blob, config: EnhanceState) => {
    runIdRef.current += 1;
    const runId = runIdRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const options: RecognizeOptions = {
      deskew: config.deskew,
      threshold: config.threshold,
      rotate: config.rotate,
      signal: controller.signal,
      onProgress: (next) => {
        if (runId === runIdRef.current) setProgress(next);
      },
    };
    if (config.invert !== 'auto') options.invert = config.invert === 'on';

    setPhase('recognizing');
    setError(null);
    setPreviewEnhanced(false);
    setLastRunKey(JSON.stringify(config));
    setProgress({ stage: 'preprocess', percent: 2, message: '正在读取并增强图片…' });

    try {
      const recognized = await recognizeGcode(source, options);
      if (runId !== runIdRef.current) return;
      setResult(recognized.result);
      setEditedCode(recognized.result.code);
      setEnhancedUrl(recognized.enhancedDataUrl || null);
      setProgress({
        stage: 'done',
        percent: 100,
        message: recognized.result.code ? '识别完成，请校对后导入' : '识别完成，但未发现可用的 G 代码',
      });
      setPreviewEnhanced(Boolean(recognized.enhancedDataUrl));
      setPhase('done');
    } catch (err) {
      if (runId !== runIdRef.current) return;
      if (isAbortError(err)) return;
      const message = err instanceof Error ? err.message : String(err);
      setError(message || '本地识别失败，请重试。');
      setPhase('error');
    }
  };

  const handleFile = async (picked: File) => {
    const looksImage = picked.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif|heic|heif)$/i.test(picked.name);
    if (!looksImage) {
      onNotify('请选择 JPG、PNG、WebP 等图片文件', 'warn');
      return;
    }
    if (picked.size > 30 * 1024 * 1024) {
      onNotify('图片超过 30 MB，请压缩后再试', 'warn');
      return;
    }
    if (sourceUrlRef.current) URL.revokeObjectURL(sourceUrlRef.current);
    const url = URL.createObjectURL(picked);
    sourceUrlRef.current = url;
    setSourceUrl(url);
    setFile(picked);
    setFileName(picked.name || '相机照片');
    setResult(null);
    setEditedCode('');
    setEnhancedUrl(null);
    setLastRunKey(null);
    setError(null);
    setPreviewEnhanced(false);
    await runRecognition(picked, enhance);
  };

  const onInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    if (picked) void handleFile(picked);
  };

  const loadSample = async () => {
    if (sampleLoading) return;
    setSampleLoading(true);
    try {
      const response = await fetch(asset('samples/gcode-sample.png'));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const blob = await response.blob();
      const sample = new File([blob], '示例程序单.png', { type: blob.type || 'image/png' });
      await handleFile(sample);
    } catch {
      onNotify('示例图片加载失败，请检查离线缓存后重试', 'warn');
    } finally {
      setSampleLoading(false);
    }
  };

  const handleRerun = () => {
    if (file && phase !== 'recognizing') void runRecognition(file, enhance);
  };

  const cycleInvert = () => {
    const next: InvertMode = enhance.invert === 'auto' ? 'on' : enhance.invert === 'on' ? 'off' : 'auto';
    updateEnhance({ invert: next });
  };

  const rotate = () => updateEnhance({ rotate: (enhance.rotate + 90) % 360 });

  const toggleDeskew = () => updateEnhance({ deskew: !enhance.deskew });
  const toggleThreshold = () => updateEnhance({ threshold: !enhance.threshold });

  const showEnhanced = previewEnhanced && Boolean(enhancedUrl);
  const imageSrc = showEnhanced ? enhancedUrl! : sourceUrl;
  const imageStyle = showEnhanced
    ? undefined
    : {
        transform: `rotate(${enhance.rotate}deg) scale(${enhance.rotate % 180 === 90 ? 0.68 : 1})`,
        filter: enhance.invert === 'on' ? 'invert(1)' : enhance.threshold ? 'grayscale(1) contrast(1.75)' : 'contrast(1.08)',
      };

  const confidence = result?.confidence ?? 0;
  const confidenceTone = confidence >= 85 ? 'is-high' : confidence >= 65 ? 'is-mid' : 'is-low';
  const recognizing = phase === 'recognizing';
  const activeStep = stageIndex(progress);

  return (
    <section className="screen screen-ocr" aria-label="拍照识别 G 代码">
      <input
        ref={cameraInputRef}
        className="ocr-file-input"
        type="file"
        accept="image/*"
        capture="environment"
        tabIndex={-1}
        aria-hidden="true"
        onChange={onInputChange}
      />
      <input
        ref={galleryInputRef}
        className="ocr-file-input"
        type="file"
        accept="image/*"
        tabIndex={-1}
        aria-hidden="true"
        onChange={onInputChange}
      />

      <div className="ocr-wrap">
        <header className="ocr-head">
          <div>
            <span className="eyebrow">LOCAL OCR · WASM</span>
            <h2>拍照识程序</h2>
            <p>拍下机床屏幕或程序单，在本机识别成可模拟的 G 代码。</p>
          </div>
          <span className="ocr-privacy-pill"><ShieldCheck size={14} /> 图片不上传</span>
        </header>

        <div className={`ocr-layout ${!sourceUrl ? 'is-empty' : ''}`}>
          <div className="ocr-left">
            {!sourceUrl ? (
              <div className="ocr-empty-card">
                <div className="ocr-capture-visual" aria-hidden="true">
                  <span className="cap-corner cap-tl" />
                  <span className="cap-corner cap-tr" />
                  <span className="cap-corner cap-bl" />
                  <span className="cap-corner cap-br" />
                  <div className="cap-scanline" />
                  <div className="cap-code">
                    <span style={{ width: '38%' }} /><span style={{ width: '72%' }} /><span style={{ width: '58%' }} /><span style={{ width: '84%' }} /><span style={{ width: '46%' }} /><span style={{ width: '66%' }} />
                  </div>
                  <span className="cap-badge"><ScanLine size={13} /> 识别程序段</span>
                </div>
                <h3>拍下程序文字，自动整理成 G 代码</h3>
                <p>适用于程序单、纸张和机床屏幕。识别、纠偏与清洗全部在手机本地完成，不需要联网调用 AI。</p>
                <div className="ocr-capture-actions">
                  <button type="button" className="btn btn-primary ocr-shot-btn" onClick={() => cameraInputRef.current?.click()}>
                    <Camera size={18} /> 拍照识别
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => galleryInputRef.current?.click()}>
                    <Images size={17} /> 从相册选择
                  </button>
                </div>
                <button type="button" className="text-btn ocr-sample-btn" onClick={() => void loadSample()} disabled={sampleLoading}>
                  <Sparkles size={14} /> {sampleLoading ? '正在准备示例图片…' : '没有照片？用示例图片体验'}
                </button>
                <div className="ocr-tips-row">
                  <div className="ocr-tip"><span>01</span><p><b>光线均匀</b>避免反光和手指遮挡</p></div>
                  <div className="ocr-tip"><span>02</span><p><b>文字水平</b>画面只保留程序区域</p></div>
                  <div className="ocr-tip"><span>03</span><p><b>一行不丢</b>包含 G、坐标与参数</p></div>
                </div>
              </div>
            ) : (
              <>
                <div className="ocr-preview-card">
                  <div className="ocr-preview-stage">
                    {imageSrc && <img className="ocr-preview-img" src={imageSrc} alt="待识别的程序照片" style={imageStyle} draggable={false} />}
                    <span className="ocr-preview-tag"><i /> {showEnhanced ? '增强预览' : '原图'}</span>
                    {showEnhanced && (
                      <button type="button" className="ocr-preview-toggle" onClick={() => setPreviewEnhanced(false)}>
                        <Eye size={13} /> 看原图
                      </button>
                    )}
                    {!showEnhanced && enhancedUrl && phase !== 'recognizing' && (
                      <button type="button" className="ocr-preview-toggle" onClick={() => setPreviewEnhanced(true)}>
                        <Eye size={13} /> 看增强图
                      </button>
                    )}
                    {recognizing && (
                      <div className="ocr-processing" role="status" aria-live="polite">
                        <span className="ocr-spinner"><RefreshCw size={18} /></span>
                        <strong>{progress.message || '正在识别…'}</strong>
                        <div className="ocr-progress-track"><i style={{ width: `${Math.max(3, progress.percent)}%` }} /></div>
                        <span className="ocr-processing-meta">{progress.percent}% · {progress.stage === 'loading' ? '首次会加载本地模型' : '本机离线处理'}</span>
                      </div>
                    )}
                  </div>
                  <div className="ocr-preview-meta">
                    <span className="ocr-file-name">{fileName}</span>
                    <span className="ocr-local-mark"><ShieldCheck size={12} /> 本地处理</span>
                  </div>
                </div>

                <div className="ocr-controls-card">
                  <div className="ocr-tools" role="group" aria-label="图像增强设置">
                    <button type="button" className={`ocr-toggle ${enhance.deskew ? 'is-on' : ''}`} aria-pressed={enhance.deskew} onClick={toggleDeskew}>
                      <i /> 自动纠偏
                    </button>
                    <button type="button" className={`ocr-toggle ${enhance.threshold ? 'is-on' : ''}`} aria-pressed={enhance.threshold} onClick={toggleThreshold}>
                      <i /> 二值化
                    </button>
                    <button type="button" className={`ocr-toggle ${enhance.invert !== 'off' ? 'is-on' : ''}`} aria-pressed={enhance.invert !== 'off'} onClick={cycleInvert} title="切换反色：自动 / 开启 / 关闭">
                      <i /> 反色 · {invertLabel[enhance.invert]}
                    </button>
                    <button type="button" className="ocr-toggle is-action" onClick={rotate} title="顺时针旋转 90 度">
                      <RotateCw size={13} /> {enhance.rotate ? `已转 ${enhance.rotate}°` : '旋转 90°'}
                    </button>
                  </div>
                  {dirty && phase !== 'recognizing' && (
                    <p className="ocr-dirty-note"><Info size={13} /> 增强参数已修改，点“应用设置并重新识别”后生效。</p>
                  )}
                  <div className="ocr-action-row">
                    <button type="button" className="btn btn-primary btn-small ocr-rerun-btn" onClick={handleRerun} disabled={recognizing || !file}>
                      {recognizing ? <RefreshCw size={14} className="spin-icon" /> : <Sparkles size={14} />}
                      {recognizing ? '识别中…' : dirty ? '应用设置并重新识别' : '重新识别'}
                    </button>
                    <button type="button" className="btn btn-secondary btn-small" onClick={() => cameraInputRef.current?.click()}>
                      <Camera size={15} /> 再拍
                    </button>
                    <button type="button" className="btn btn-ghost btn-small" onClick={() => galleryInputRef.current?.click()}>
                      <Images size={15} /> 相册
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="ocr-right">
            {error && !result && (
              <div className="ocr-error-card" role="alert">
                <span className="ocr-error-icon"><AlertTriangle size={20} /></span>
                <div>
                  <h3>这次没有识别成功</h3>
                  <p>{error}</p>
                  <p className="ocr-error-hint">请确认照片为 JPG / PNG 且文字清晰；如果刚更新过应用，请联网刷新一次以缓存本地 OCR 资源。</p>
                  <button type="button" className="btn btn-secondary btn-small" onClick={handleRerun} disabled={!file || recognizing}>
                    <RefreshCw size={14} /> 重试
                  </button>
                </div>
              </div>
            )}

            {!result && recognizing && (
              <div className="ocr-status-card" role="status" aria-live="polite">
                <div className="ocr-status-top">
                  <span className="ocr-status-icon"><ScanLine size={18} /></span>
                  <div>
                    <strong>正在本机识别</strong>
                    <p>{progress.message || '正在准备…'}</p>
                  </div>
                  <span className="ocr-percent">{progress.percent}%</span>
                </div>
                <div className="ocr-progress-track is-large"><i style={{ width: `${Math.max(3, progress.percent)}%` }} /></div>
                <div className="ocr-stages">
                  {STEPS.map((label, index) => (
                    <span key={label} className={`ocr-stage ${index < activeStep ? 'is-done' : index === activeStep ? 'is-active' : ''}`}>
                      <i>{index < activeStep ? <Check size={10} strokeWidth={3} /> : index + 1}</i>{label}
                    </span>
                  ))}
                </div>
                <p className="ocr-status-note"><ShieldCheck size={13} /> 首次识别需加载约 10–15 MB 的本地模型，之后可离线使用。照片不会离开这台设备。</p>
              </div>
            )}

            {!result && !recognizing && !error && (
              <div className="ocr-how-card">
                <span className="eyebrow">HOW IT WORKS</span>
                <h3>从照片到刀路，只要三步</h3>
                <ol className="ocr-steps-list">
                  <li><span>1</span><div><strong>拍摄或选图</strong><p>尽量只拍程序文字，保持清晰、方向大致水平。</p></div></li>
                  <li><span>2</span><div><strong>本机增强与识别</strong><p>自动纠偏、对比度增强、Tesseract OCR 与 G 代码混淆修正。</p></div></li>
                  <li><span>3</span><div><strong>校对后导入模拟</strong><p>在可编辑结果中逐行核对，再一键生成刀路与诊断。</p></div></li>
                </ol>
                <div className="ocr-local-banner">
                  <ShieldCheck size={18} />
                  <div><strong>没有云端 AI，没有上传</strong><span>识别模型随应用一起离线缓存；图片和程序只留在当前设备。</span></div>
                </div>
              </div>
            )}

            {result && (
              <div className="ocr-result-card">
                <div className="ocr-result-head">
                  <div>
                    <span className="eyebrow">REVIEW &amp; IMPORT</span>
                    <h3>识别结果</h3>
                  </div>
                  <span className={`ocr-confidence ${confidenceTone}`} title="按 OCR 字符置信度估算">
                    <i /> {confidence}% 置信度
                  </span>
                </div>

                <div className="ocr-metrics">
                  <div><span>有效行</span><strong>{linesCount}</strong></div>
                  <div><span>自动修正</span><strong>{result.corrections}</strong></div>
                  <div><span>耗时</span><strong>{result.elapsedMs >= 1000 ? `${(result.elapsedMs / 1000).toFixed(1)}s` : `${result.elapsedMs}ms`}</strong></div>
                </div>

                {result.warnings.length > 0 && (
                  <div className="ocr-warnings">
                    <div className="ocr-warnings-head"><AlertTriangle size={14} /> 校对提醒 <span>{result.warnings.length}</span></div>
                    <ul>
                      {result.warnings.map((w, i) => <li key={`${i}-${w.slice(0, 12)}`}>{w}</li>)}
                    </ul>
                  </div>
                )}

                <label className="ocr-code-label" htmlFor="ocr-code-review">
                  <span>校对 G 代码 <small>可以直接修改</small></span>
                  <em><CircleCheck size={12} /> {linesCount} 行</em>
                </label>
                <textarea
                  id="ocr-code-review"
                  className="ocr-code-editor"
                  value={editedCode}
                  onChange={(e) => setEditedCode(e.target.value)}
                  spellCheck={false}
                  autoCapitalize="characters"
                  autoCorrect="off"
                  placeholder="未识别出可用 G 代码。可以在这里手动输入，或调整增强参数后重新识别。"
                  aria-label="识别后的 G 代码，可编辑"
                />

                <details className="ocr-raw">
                  <summary><span>查看 OCR 原始输出</span><small>用于对照异常字符</small></summary>
                  <pre>{result.rawText || '（空）'}</pre>
                </details>

                <div className="ocr-result-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-block ocr-apply-btn"
                    disabled={!editedCode.trim() || recognizing}
                    onClick={() => onApply({ code: editedCode, confidence })}
                  >
                    <Route size={18} /> 导入并模拟刀路
                  </button>
                </div>
                <p className="ocr-result-note">导入后会新建一份程序并打开刀路预览。识别只是辅助输入，请对照原图核对尺寸、小数点和圆弧参数。</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
