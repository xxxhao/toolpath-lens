import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Check, CircleCheck, Copy, Download, Info, Smartphone, X } from 'lucide-react';
import './installSheet.css';

type Platform = 'ios' | 'android' | 'desktop';

interface DeviceInfo {
  platform: Platform;
  inApp: boolean;
}

interface InstallSheetProps {
  canInstall: boolean;
  standalone: boolean;
  installUrl: string;
  onClose: () => void;
  onInstall: () => void | Promise<void>;
  onNotify: (message: string, tone?: 'info' | 'ok' | 'warn') => void;
}

function detectDevice(): DeviceInfo {
  const ua = navigator.userAgent || '';
  const isIPadOS = /Macintosh/i.test(ua) && (navigator.maxTouchPoints || 0) > 1;
  const platform: Platform = /iPad|iPhone|iPod/i.test(ua) || isIPadOS ? 'ios' : /Android/i.test(ua) ? 'android' : 'desktop';
  const inApp = /MicroMessenger|MQQBrowser|QQ\/|Weibo|DingTalk|AliApp|AlipayClient|wxwork|Lark|Feishu/i.test(ua);
  return { platform, inApp };
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 继续尝试兼容方案。
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function platformLabel(device: DeviceInfo): { label: string; hint: string } {
  if (device.inApp && device.platform !== 'desktop') return { label: 'App 内置浏览器', hint: '需要换到系统浏览器' };
  if (device.platform === 'ios') return { label: 'iPhone / iPad', hint: '使用 Safari 添加' };
  if (device.platform === 'android') return { label: 'Android', hint: 'Chrome / 系统浏览器' };
  return { label: '电脑浏览器', hint: 'Chrome / Edge / Safari' };
}

export default function InstallSheet({ canInstall, standalone, installUrl, onClose, onInstall, onNotify }: InstallSheetProps) {
  const [device] = useState<DeviceInfo>(() => detectDevice());
  const [copied, setCopied] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const timer = window.setTimeout(() => panelRef.current?.focus(), 50);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const handleCopy = async () => {
    const ok = await copyText(installUrl);
    if (ok) {
      setCopied(true);
      onNotify('安装链接已复制，请到系统浏览器粘贴打开', 'ok');
    } else {
      onNotify('复制失败，请长按或手动选择地址复制', 'warn');
    }
  };

  const iosSteps: ReactNode[] = [
    <>确认本页是用 <strong>Safari</strong> 打开的；如果当前在微信 / QQ 或其它浏览器，请先复制下方地址到 Safari 打开。</>,
    <>点屏幕底部工具栏中间的 <strong>「分享」</strong> 按钮（方框带向上箭头，iPad 在右上角）。</>,
    <>向下滑动，选择 <strong>「添加到主屏幕」</strong>，再点右上角的 <strong>「添加」</strong>。</>,
  ];

  const androidSteps: ReactNode[] = [
    <>使用 <strong>Chrome</strong> 或手机自带浏览器打开本页，并保持联网完成首次加载。</>,
    <>点浏览器右上角的 <strong>「⋮」</strong> 菜单，选择 <strong>「安装应用」</strong> 或 <strong>「添加到主屏幕」</strong>。</>,
    <>在弹窗里点 <strong>「安装」</strong>，然后回到手机主屏幕找到「刀路速览」。</>,
  ];

  const desktopSteps: ReactNode[] = [
    <>在 <strong>Chrome / Edge</strong> 中，点地址栏右侧的安装图标；或打开浏览器菜单，选择 <strong>「安装刀路速览」</strong>。</>,
    <>Edge 也可以走 <strong>菜单 →「应用」→「将此站点作为应用安装」</strong>。Safari 可在「文件」菜单选择「添加到程序坞」。</>,
    <>手机安装请把下方地址发到手机，再用 <strong>Chrome</strong> 或 <strong>Safari</strong> 打开。</>,
  ];

  const quickSteps: ReactNode[] = [
    <>点下方 <strong>「一键安装到主屏」</strong>，在浏览器弹窗中确认安装。</>,
    <>回到手机主屏幕，就能看到独立图标「刀路速览」。</>,
    <>首次保持联网，让 OCR 模型缓存完成；之后即可断网使用。</>,
  ];

  const steps = canInstall && !standalone
    ? quickSteps
    : device.platform === 'ios'
      ? iosSteps
      : device.platform === 'android'
        ? androidSteps
        : desktopSteps;
  const platform = platformLabel(device);
  const topLabel = canInstall && !standalone ? '一键安装已就绪' : platform.label;
  const topHint = canInstall && !standalone ? '浏览器支持直接安装' : platform.hint;
  const heroTone = standalone ? 'is-done' : canInstall ? 'is-ready' : device.inApp ? 'is-warn' : 'is-guide';
  const heroTitle = standalone
    ? '已安装，正在 App 模式运行'
    : canInstall
      ? '一键安装，无需应用商店'
      : device.inApp
        ? '先换到系统浏览器'
        : device.platform === 'ios'
          ? '用 Safari 把它装进主屏幕'
          : device.platform === 'android'
            ? '用 Chrome 把它装进主屏幕'
            : '在电脑上也可以安装为应用';
  const heroText = standalone
    ? '现在已是独立应用窗口，离线缓存可用。可以从主屏幕直接启动。'
    : canInstall
      ? '你的浏览器支持 PWA 安装。点下方按钮并确认后，主屏会出现「刀路速览」，全屏运行并支持离线。'
      : device.inApp
        ? '当前是微信 / QQ 等 App 的内置浏览器，不能直接安装。请先换到系统浏览器，再按下面的步骤添加。'
        : device.platform === 'ios'
          ? 'iPhone / iPad 不需要下载安装包：用 Safari 把当前网页添加到主屏幕即可。'
          : device.platform === 'android'
            ? '用 Chrome 或系统浏览器把当前网页添加到主屏幕即可；也可以从 GitHub Releases 下载 Android 离线 APK 直接安装。'
            : '电脑浏览器可以把它装成独立窗口应用；手机安装请把下方链接发送到手机，用系统浏览器打开。';
  const statusIcon: ReactNode = standalone
    ? <CircleCheck size={22} />
    : canInstall
      ? <Download size={22} />
      : device.inApp
        ? <AlertTriangle size={22} />
        : <Smartphone size={22} />;

  return (
    <div className="sheet-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        className="sheet-panel isheet-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="install-title"
        tabIndex={-1}
        ref={panelRef}
      >
        <div className="sheet-grab" aria-hidden="true" />
        <header className="sheet-head">
          <div>
            <span className="eyebrow">INSTALL AS APP</span>
            <h2 id="install-title">安装到手机</h2>
          </div>
          <button type="button" className="icon-btn isheet-close" onClick={onClose} aria-label="关闭安装说明"><X size={19} /></button>
        </header>

        <div className="sheet-scroll isheet-scroll">
          <div className={`isheet-hero ${heroTone}`}>
            <span className="isheet-hero-icon">{statusIcon}</span>
            <div>
              <strong>{heroTitle}</strong>
              <p>{heroText}</p>
            </div>
          </div>

          {device.inApp && !standalone && (
            <div className="isheet-alert" role="note">
              <Info size={15} />
              <p>检测到你正在 App 内置浏览器中打开。请点右上角「···」→「在浏览器打开」；或复制下方链接到 Chrome / Safari 打开。如果菜单里没有该选项，请直接复制链接。</p>
            </div>
          )}

          <div className="isheet-platform-row">
            <span className="isheet-platform"><b>{topLabel}</b>{topHint}</span>
            <span className="isheet-step-count">{steps.length} 步完成</span>
          </div>
          <ol className="isheet-steps">
            {steps.map((step, index) => (
              <li key={index}>
                <span className="isheet-step-number">{index + 1}</span>
                <p>{step}</p>
              </li>
            ))}
          </ol>

          {!standalone && (
            <div className="isheet-url">
              <label htmlFor="install-url">在手机浏览器中打开这个地址</label>
              <div className="isheet-url-box">
                <code id="install-url">{installUrl}</code>
                <button type="button" className="isheet-copy-btn" onClick={() => void handleCopy()} aria-label="复制安装链接">
                  {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? '已复制' : '复制'}
                </button>
              </div>
            </div>
          )}

          <div className="isheet-faq">
            <strong><Info size={14} /> PWA 和 Android APK 怎么选？</strong>
            <p>刀路速览提供两种安装方式：网页端 <b>PWA</b>（按上面的步骤添加到主屏幕，无需应用商店），以及 <a href="https://github.com/xxxhao/toolpath-lens/releases/latest" target="_blank" rel="noreferrer noopener">Android 离线 APK</a>（从 GitHub Releases 下载，Android 10+，安装包已内置 OCR 资源）。微信内不方便使用浏览器时，直接下载 APK 安装即可。</p>
          </div>
        </div>

        <footer className="sheet-footer isheet-footer">
          {canInstall && !standalone ? (
            <div className="isheet-footer-row">
              <button type="button" className="btn btn-ghost" onClick={onClose}>稍后</button>
              <button type="button" className="btn btn-primary isheet-install-btn" onClick={() => void onInstall()}>
                <Download size={17} /> 一键安装到主屏
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn-secondary btn-block" onClick={onClose}>{standalone ? '完成' : '知道了'}</button>
          )}
        </footer>
      </div>
    </div>
  );
}
