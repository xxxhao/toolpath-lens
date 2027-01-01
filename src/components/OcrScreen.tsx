import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CircleCheck,
  Crop,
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
import { isAbortError, type RecognizeOptions } from '../ocr/recognizer';
import { recognizeGcodeSmart } from '../ocr/smart';
import type { OcrProgress, OcrResult } from '../ocr/types';
import {
  CROP_MAX_SIDE,
  FULL_CROP,
  canvasToPreviewUrl,
  clampCropRect,
  cropCanvas,
  decodeCropSource,
  isFullCrop,
  type CropRect,
} from '../ocr/crop';
import type { ImageSource } from '../ocr/preprocess';
import ImageCropper from './ImageCropper';
import ImagePreviewConfirm from './ImagePreviewConfirm';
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

interface CropperState {
  /** 归一化后的完整原图，用于生成任意选区，也用于再次截取。 */
  source: HTMLCanvasElement;
  /** 仅用于截取弹层预览的本地 object URL。 */
  previewUrl: string;
  name: string;
  initialRect: CropRect;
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
  const [workingCanvas, setWorkingCanvas] = useState<HTMLCanvasElement | null>(null);
  const [sourceCanvas, setSourceCanvas] = useState<HTMLCanvasElement | null>(null);
  const [cropRect, setCropRect] = useState<CropRect>(FULL_CROP);
  const [fileName, setFileName] = useState('');
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [enhancedUrl, setEnhancedUrl] = useState<string | null>(null);
  const [previewEnhanced, setPreviewEnhanced] = useState(false);
  const [result, setResult] = useState<OcrResult | null>(null);
  const [editedCode, setEditedCode] = useState('');
  const [engine, setEngine] = useState<'tesseract' | 'paddle' | null>(null);
  const [progress, setProgress] = useState<OcrProgress>({ stage: 'preprocess', percent: 0, message: '准备识别' });
  const [error, setError] = useState<string | null>(null);
  const [enhance, setEnhance] = useState<EnhanceState>(DEFAULT_ENHANCE);
  const [lastRunKey, setLastRunKey] = useState<string | null>(null);
  const [sampleLoading, setSampleLoading] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [cropBusy, setCropBusy] = useState(false);
  const [cropper, setCropper] = useState<CropperState | null>(null);
  const [pending, setPending] = useState<CropperState | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);
  const sourceUrlRef = useRef<string | null>(null);
  const cropperRef = useRef<CropperState | null>(null);
  const pendingRef = useRef<CropperState | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const cropBusyRef = useRef(false);
  const decodeSeqRef = useRef(0);

  useEffect(() => () => {
    abortRef.current?.abort();
    decodeSeqRef.current += 1;
    if (sourceUrlRef.current) URL.revokeObjectURL(sourceUrlRef.current);
    if (cropperRef.current) URL.revokeObjectURL(cropperRef.current.previewUrl);
    if (pendingRef.current) URL.revokeObjectURL(pendingRef.current.previewUrl);
  }, []);

  const configKey = JSON.stringify(enhance);
  const dirty = lastRunKey !== null && configKey !== lastRunKey;
  const linesCount = useMemo(() => editedCode.split('\n').filter((line) => line.trim()).length, [editedCode]);

  const updateEnhance = (patch: Partial<EnhanceState>) => {
    setEnhance((prev) => ({ ...prev, ...patch }));
    setPreviewEnhanced(false);
  };

  const runRecognition = async (source: ImageSource, config: EnhanceState) => {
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
    setEngine(null);
    setError(null);
    setPreviewEnhanced(false);
    setLastRunKey(JSON.stringify(config));
    setProgress({ stage: 'preprocess', percent: 2, message: '正在读取并增强图片…' });

    try {
      const recognized = await recognizeGcodeSmart(source, options);
      if (runId !== runIdRef.current) return;
      setResult(recognized.result);
      setEngine(recognized.engine);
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
    // 相册、拍照与示例都先进入「可放大确认预览」，确认后再进入手动截取；取消则保留当前结果。
    const seq = ++decodeSeqRef.current;
    setPhotoBusy(true);
    try {
      const canvas = await decodeCropSource(picked, CROP_MAX_SIDE);
      const previewUrl = await canvasToPreviewUrl(canvas);
      if (seq !== decodeSeqRef.current) {
        URL.revokeObjectURL(previewUrl);
        return;
      }
      const next: CropperState = {
        source: canvas,
        previewUrl,
        name: picked.name || '相机照片',
        initialRect: FULL_CROP,
      };
      const previous = pendingRef.current;
      if (previous) window.setTimeout(() => URL.revokeObjectURL(previous.previewUrl), 0);
      pendingRef.current = next;
      setPending(next);
    } catch {
      if (seq === decodeSeqRef.current) onNotify('照片读取失败，请换一张清晰的 JPG / PNG 图片重试', 'warn');
    } finally {
      if (seq === decodeSeqRef.current) setPhotoBusy(false);
    }
  };

  const onInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    if (picked) void handleFile(picked);
  };

  const closeCropper = () => {
    const active = cropperRef.current;
    cropperRef.current = null;
    setCropper(null);
    if (active) window.setTimeout(() => URL.revokeObjectURL(active.previewUrl), 0);
  };

  const cancelCropper = () => {
    if (cropBusyRef.current) return;
    decodeSeqRef.current += 1;
    setPhotoBusy(false);
    closeCropper();
  };

  const cancelPending = () => {
    if (photoBusy) return;
    decodeSeqRef.current += 1;
    const active = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    if (active) window.setTimeout(() => URL.revokeObjectURL(active.previewUrl), 0);
  };

  const confirmPending = () => {
    const active = pendingRef.current;
    if (!active || cropBusyRef.current) return;
    pendingRef.current = null;
    setPending(null);
    const previous = cropperRef.current;
    if (previous) window.setTimeout(() => URL.revokeObjectURL(previous.previewUrl), 0);
    cropperRef.current = active;
    setCropper(active);
  };

  const reselectFromGallery = () => {
    if (photoBusy) return;
    galleryInputRef.current?.click();
  };

  const applyCrop = async (rect: CropRect) => {
    const active = cropperRef.current;
    if (!active || cropBusyRef.current) return;
    cropBusyRef.current = true;
    setCropBusy(true);
    let cropperClosed = false;
    try {
      const normalized = clampCropRect(rect);
      const cropped = cropCanvas(active.source, normalized, CROP_MAX_SIDE);
      const previewUrl = await canvasToPreviewUrl(cropped);
      if (cropperRef.current !== active) {
        URL.revokeObjectURL(previewUrl);
        cropBusyRef.current = false;
        setCropBusy(false);
        return;
      }
      if (sourceUrlRef.current) URL.revokeObjectURL(sourceUrlRef.current);
      sourceUrlRef.current = previewUrl;
      setSourceUrl(previewUrl);
      setSourceCanvas(active.source);
      setWorkingCanvas(cropped);
      setCropRect(normalized);
      setFileName(active.name);
      setResult(null);
      setEngine(null);
      setEditedCode('');
      setEnhancedUrl(null);
      setLastRunKey(null);
      setError(null);
      setPreviewEnhanced(false);
      closeCropper();
      cropperClosed = true;
      cropBusyRef.current = false;
      setCropBusy(false);
      await runRecognition(cropped, enhance);
    } catch {
      cropBusyRef.current = false;
      setCropBusy(false);
      onNotify(cropperClosed ? '识别启动失败，请重试' : '裁剪失败，请重试', 'warn');
    }
  };

  const openRecrop = async () => {
    if (!sourceCanvas || !workingCanvas || phase === 'recognizing' || photoBusy) return;
    setPhotoBusy(true);
    try {
      const previewUrl = await canvasToPreviewUrl(sourceCanvas);
      if (cropperRef.current) {
        URL.revokeObjectURL(previewUrl);
        return;
      }
      const next: CropperState = {
        source: sourceCanvas,
        previewUrl,
        name: fileName || '程序照片',
        initialRect: cropRect,
      };
      cropperRef.current = next;
      setCropper(next);
    } catch {
      onNotify('无法打开截取编辑器，请重试', 'warn');
    } finally {
      setPhotoBusy(false);
    }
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
    if (workingCanvas && phase !== 'recognizing') void runRecognition(workingCanvas, enhance);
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
  const cropped = !isFullCrop(cropRect);

  return (
    <section className="screen screen-ocr" aria-label="拍照识别 G 代码">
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
                <p>拍下或选择照片后可手动框选程序区域，只保留需要的文字；识别、纠偏与清洗全部在手机本地完成。</p>
                <div className="ocr-capture-actions">
                  <label className="btn btn-primary ocr-shot-btn ocr-file-btn">
                    <Camera size={18} /> 拍照识别
                    <input className="ocr-file-overlay" type="file" accept="image/*" capture="environment" aria-label="拍照识别程序单" onChange={onInputChange} />
                  </label>
                  <label className="btn btn-secondary ocr-file-btn">
                    <Images size={17} /> 从相册选择
                    <input ref={galleryInputRef} className="ocr-file-overlay" type="file" accept="image/*" aria-label="从相册选择程序照片" onChange={onInputChange} />
                  </label>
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
                    <span className="ocr-preview-tag"><i /> {showEnhanced ? '增强预览' : cropped ? '裁剪图' : '原图'}</span>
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
                    <button
                      type="button"
                      className="ocr-toggle is-action ocr-crop-toggle"
                      onClick={() => void openRecrop()}
                      disabled={recognizing || photoBusy || !sourceCanvas}
                      title="重新框选要识别的图片区域"
                    >
                      <Crop size={13} /> {cropped ? '重新截取' : '手动截取'}
                    </button>
                  </div>
                  {dirty && phase !== 'recognizing' && (
                    <p className="ocr-dirty-note"><Info size={13} /> 增强参数已修改，点“应用设置并重新识别”后生效。</p>
                  )}
                  <div className="ocr-action-row">
                    <button type="button" className="btn btn-primary btn-small ocr-rerun-btn" onClick={handleRerun} disabled={recognizing || !workingCanvas}>
                      {recognizing ? <RefreshCw size={14} className="spin-icon" /> : <Sparkles size={14} />}
                      {recognizing ? '识别中…' : dirty ? '应用设置并重新识别' : '重新识别'}
                    </button>
                    <label className="btn btn-secondary btn-small ocr-file-btn">
                      <Camera size={15} /> 再拍
                      <input className="ocr-file-overlay" type="file" accept="image/*" capture="environment" aria-label="重新拍照" onChange={onInputChange} />
                    </label>
                    <label className="btn btn-ghost btn-small ocr-file-btn">
                      <Images size={15} /> 相册
                      <input ref={galleryInputRef} className="ocr-file-overlay" type="file" accept="image/*" aria-label="从相册重新选择" onChange={onInputChange} />
                    </label>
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
                  <button type="button" className="btn btn-secondary btn-small" onClick={handleRerun} disabled={!workingCanvas || recognizing}>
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
                <p className="ocr-status-note"><ShieldCheck size={13} /> 识别模型随应用离线保存；屏幕/低置信度照片会自动用增强引擎复核，照片不会离开这台设备。</p>
              </div>
            )}

            {!result && !recognizing && !error && (
              <div className="ocr-how-card">
                <span className="eyebrow">HOW IT WORKS</span>
                <h3>从照片到刀路，只要三步</h3>
                <ol className="ocr-steps-list">
                  <li><span>1</span><div><strong>拍摄或选图，再手动截取</strong><p>拖动选区只保留程序文字；也可以直接识别整张图片。</p></div></li>
                  <li><span>2</span><div><strong>本机增强与识别</strong><p>自动纠偏、对比度增强与 G 代码混淆修正；Tesseract 与 PP-OCR 双引擎自动择优。</p></div></li>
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
                {engine && (
                  <p className="ocr-engine-note" title="识别只在本机运行，图片不会上传">
                    <ShieldCheck size={12} /> 本地引擎：{engine === 'paddle' ? 'PP-OCR 屏幕文字增强' : 'Tesseract'}
                  </p>
                )}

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

      {photoBusy && !cropper && !pending && (
        <div className="ocr-photo-busy" role="status" aria-live="polite">
          <span><RefreshCw size={16} className="spin-icon" /> 正在读取照片…</span>
        </div>
      )}
      {cropper && (
        <ImageCropper
          key={cropper.previewUrl}
          imageUrl={cropper.previewUrl}
          imageWidth={cropper.source.width}
          imageHeight={cropper.source.height}
          initialRect={cropper.initialRect}
          fileName={cropper.name}
          busy={cropBusy}
          onCancel={cancelCropper}
          onConfirm={(rect) => void applyCrop(rect)}
        />
      )}
      {pending && (
        <ImagePreviewConfirm
          key={pending.previewUrl}
          imageUrl={pending.previewUrl}
          imageWidth={pending.source.width}
          imageHeight={pending.source.height}
          fileName={pending.name}
          busy={photoBusy}
          onCancel={cancelPending}
          onReselect={reselectFromGallery}
          onConfirm={confirmPending}
        />
      )}
    </section>
  );
}
