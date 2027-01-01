const numberOne = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1, minimumFractionDigits: 0 });
const numberTwo = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2, minimumFractionDigits: 0 });
const integer = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 });

export function formatClock(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) && totalSeconds > 0 ? totalSeconds : 0;
  const rounded = Math.round(safe);
  const h = Math.floor(rounded / 3600);
  const m = Math.floor((rounded % 3600) / 60);
  const s = rounded % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatMm(value: number, digits: 1 | 2 = 1): string {
  if (!Number.isFinite(value)) return '—';
  const out = digits === 2 ? numberTwo.format(value) : numberOne.format(value);
  return out === '-0' ? '0' : out;
}

export function formatInt(value: number): string {
  return Number.isFinite(value) ? integer.format(value) : '—';
}

export function formatDateTime(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(timestamp));
  } catch {
    return '';
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function countProgramLines(code: string): number {
  if (!code) return 0;
  return code.replace(/\r\n?/g, '\n').split('\n').length;
}

