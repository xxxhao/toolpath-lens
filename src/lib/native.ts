export interface ToolpathNativeBridge {
  /** Android WebView 原生桥：把文本保存到“下载/ToolpathLens”，返回提示文案。 */
  saveTextFile(name: string, content: string): string;
}

/** 在 Android 离线 APK 中由 MainActivity 注入；普通浏览器 / PWA 下为 null。 */
export function getNativeBridge(): ToolpathNativeBridge | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { ToolpathNative?: Partial<ToolpathNativeBridge> }).ToolpathNative;
  if (candidate && typeof candidate.saveTextFile === 'function') return candidate as ToolpathNativeBridge;
  return null;
}
