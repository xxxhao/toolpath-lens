/**
 * OCR 文本 → 可回读的 G 代码。
 *
 * 设计原则：只做“高置信度的字符级修正”，绝不猜测整行。无法成形的行会以
 * code: '' + warnings 返回，交给用户在界面上对照照片校对。
 */
import type { OcrLine, OcrResult } from './types';

export interface RawOcrLine {
  text: string;
  /** Tesseract 行置信度 0..100；缺失或 -1 时使用启发式估算。 */
  confidence?: number;
  bbox?: { x0: number; y0: number; x1: number; y1: number };
}

export interface CleanLineResult {
  raw: string;
  /** 规范化后的单行代码；无法成形或纯噪声时为空字符串。 */
  code: string;
  valid: boolean;
  empty: boolean;
  noiseOnly: boolean;
  corrections: number;
  removedChars: number;
  warnings: string[];
  commentOnly: boolean;
  isHeader: boolean;
  /** 0..100，启发式或 Tesseract 置信度融合后的结果。 */
  confidence: number;
}

/**
 * Tesseract 白名单：G 代码用到的字符（仅大写 + 数字 + 符号），末尾必须有空格，
 * 否则 Tesseract 7 会把词间空格识别成下划线/粘连，并让整行置信度变成 0。
 * 不含小写字母可避免把 1 误读成 l、把数字间噪声读成 e。清洗时仍会统一大写。
 */
export const OCR_WHITELIST =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.%+-/#(),=*:[]<>_$;! ";

const ADDRESS_LETTER = /[A-Z]/;
const DIGIT = /[0-9]/;

/** 数字上下文中常见的 OCR 易混字母。 */
const CONFUSION: Record<string, string> = {
  O: '0',
  Q: '0',
  D: '0',
  I: '1',
  L: '1',
  '|': '1',
  Z: '2',
  S: '5',
  B: '8',
  G: '6',
  T: '7',
};

const PROGRAM_DIGITS = /^[0-9OQILSZBGDT|]+$/;

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function normalizeWidth(input: string): string {
  let out = '';
  for (const raw of input) {
    const code = raw.charCodeAt(0);
    if (code === 0x3000) out += ' ';
    else if (code >= 0xff01 && code <= 0xff5e) out += String.fromCharCode(code - 0xfee0);
    else if ('−–—﹣－'.includes(raw)) out += '-';
    else if ('×✕✖╳'.includes(raw)) out += 'X';
    else if ('￥¥'.includes(raw)) out += 'Y';
    else out += raw;
  }
  return out;
}

function fixProgramDigits(raw: string): { digits: string; corrections: number } {
  let digits = '';
  let corrections = 0;
  for (const ch of raw) {
    if (DIGIT.test(ch)) { digits += ch; continue; }
    const map: Record<string, string> = { O: '0', Q: '0', D: '0', I: '1', L: '1', '|': '1', Z: '2', S: '5', B: '8', G: '6', T: '7' };
    if (map[ch]) { digits += map[ch]; corrections++; }
  }
  return { digits, corrections };
}

function sanitizeComment(content: string): string {
  return content
    .toUpperCase()
    .replace(/[{}\[\]<>"'`|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .trim();
}

interface SplitResult {
  codePart: string;
  comments: string[];
}

/** 从一行中拆出括号注释，并在顶层分号处截断。花括号视为噪声丢弃。 */
function splitComments(line: string): SplitResult {
  let codePart = '';
  let comment = '';
  let inComment = false;
  const comments: string[] = [];
  const push = () => {
    const c = sanitizeComment(comment);
    // 只保留含字母/数字/中文的注释，避免把 (---) 一类 OCR 噪声带进代码。
    if (c && /[A-Z0-9\u4e00-\u9fff]/.test(c)) comments.push(c);
    comment = '';
  };
  for (const ch of line) {
    if (!inComment) {
      if (ch === '(') { inComment = true; comment = ''; continue; }
      if (ch === ';') break;
      if (ch === '{' || ch === '}') continue;
      codePart += ch;
    } else {
      if (ch === ')') { push(); inComment = false; continue; }
      if (ch === '(') continue;
      if (ch === '{' || ch === '}') { comment += ' '; continue; }
      comment += ch;
    }
  }
  // 未闭合的括号按注释处理（OCR 经常漏掉右括号）。
  if (inComment) push();
  return { codePart, comments };
}

/** 当前位置的字母是否像一个带数字的新地址词，例如 Y-3.、I5、S1000。 */
function canStartNumberedWord(s: string, i: number): boolean {
  if (i >= s.length || !ADDRESS_LETTER.test(s[i])) return false;
  let j = i + 1;
  if (j < s.length && (s[j] === '+' || s[j] === '-')) j++;
  return j < s.length && (DIGIT.test(s[j]) || s[j] === '.');
}

/** 数字开头是否像一串易混字符，例如 XIO（→ X10）、YIS（→ Y15）。 */
function looksLikeConfusionRun(s: string, i: number): boolean {
  const c = s[i];
  if (c === 'O') return true;
  if (!(c in CONFUSION)) return false;
  const next = s[i + 1];
  return next !== undefined && (DIGIT.test(next) || next === '.' || next in CONFUSION);
}

function normalizeValue(sign: string, raw: string): string | null {
  if (!/[0-9]/.test(raw)) return null;
  let value = raw;
  if (value.startsWith('.')) value = '0' + value;
  return (sign === '-' ? '-' : '') + value;
}

interface ScannedWord {
  token: string | null;
  next: number;
  corrections: number;
}

/**
 * 扫描一个地址词。G/M 只允许 2 位整数（支持 G54.1），其余地址允许任意位数。
 * 当数字区里出现易混字母时，只有在它不可能是一个带数值的新地址词的情况下才修正。
 *
 * 输入保留词间空白：Tesseract 会把漏读地址字母的数值识别成独立片段（如 “GO 750.”），
 * 合并扫描时必须让空白成为 G/M 的边界，避免把本应丢弃的 “750.” 拼成 G07.
 * 同时兼容 “G 0 0”（逐字符空格）和 “X - 5 . 5” 这类 OCR 分词。
 */
function scanWord(s: string, start: number): ScannedWord {
  const addr = s[start];
  const isGM = addr === 'G' || addr === 'M';
  let i = start + 1;
  let sign = '';
  // 地址与符号/数值之间允许 OCR 空格：X - 10.5
  let j = i;
  while (j < s.length && /\s/.test(s[j])) j++;
  if (j < s.length && (s[j] === '+' || s[j] === '-')) { sign = s[j]; i = j + 1; } else { i = j; }
  while (i < s.length && /\s/.test(s[i])) i++;
  let raw = '';
  let corrections = 0;
  let digits = 0;
  let dotSeen = false;
  let digitSeen = false;
  let separated = false;

  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { separated = true; i++; continue; }
    if (DIGIT.test(c)) {
      if (isGM && !dotSeen) {
        // G/M 整数位已满：后面的数字必须另起一个词（通常是漏掉地址字母的噪声）。
        if (digits >= 2) break;
        // 已有数值后又跨过空白遇到多位数字（如 “GO 750.”）：不要拼进 G/M。
        // 但 “G 0 0” 这种单个数字片段仍允许合并成 G00。
        if (separated && raw.length > 0) {
          let run = 1;
          while (i + run < s.length && DIGIT.test(s[i + run])) run++;
          if (run > 1) break;
        }
      } else if (!isGM && separated && raw.length > 0) {
        // 普通地址同理：已有数值后跨空白遇到多位数字，通常是漏了地址字母的新片段
        // （如 “YO. 110.” 里漏读的 I）。只允许逐个数字的 OCR 空格（X 1 0 . 5）。
        let run = 1;
        while (i + run < s.length && DIGIT.test(s[i + run])) run++;
        if (run > 1) break;
      }
      raw += c;
      digitSeen = true;
      if (!dotSeen) digits++;
      i++;
      separated = false;
      continue;
    }
    if (c === '.') {
      if (isGM && !digitSeen) { i++; continue; }
      if (dotSeen) { i++; continue; }
      raw += '.';
      dotSeen = true;
      i++;
      separated = false;
      continue;
    }
    if (c === '|' || ADDRESS_LETTER.test(c)) {
      const mapped = CONFUSION[c];
      if (mapped !== undefined) {
        // 能成立为“带数值的新地址”（且不是 O/Q 等程序号场景）时，让它另起一个词。
        if (c !== 'O' && canStartNumberedWord(s, i)) break;
        // Tesseract 7 保留空格后，“IO.” 往往是新地址 I0（I 被读成 1 并与 O 连在一起）。
        // 跨过空白的 I 不要再并入上一个坐标值，否则 Y1. IO. 会被误并成 Y1.10。
        if (separated && c === 'I' && (digitSeen || dotSeen)) break;
        // 值已经开始（已有数字/小数点）、或本身就是 0 的长度位时才修正；
        // G/M 的数字区很短，可以再放宽一点（如 MOI → M01）。
        // 对普通地址，值首字符只接受 O，避免把 “HELLO” 这样的字母词误改成数字。
        const startsBeforeZero =
          !digitSeen && !dotSeen && s[i + 1] === 'O' && 'ILSZB'.includes(c);
        const numericContext =
          digitSeen || dotSeen || c === 'O' || startsBeforeZero || (isGM && looksLikeConfusionRun(s, i));
        if (!numericContext) break;
        // G/M 整数位已满，后面又出现易混字母：让它成为下一个地址词/噪声。
        if (isGM && !dotSeen && digits >= 2) break;
        raw += mapped;
        digitSeen = true;
        corrections++;
        if (!dotSeen) digits++;
        i++;
        separated = false;
        continue;
      }
      // 不是已知易混字符：一律视为下一个地址词或噪声。
      break;
    }
    // 其他杂字符（+ 号出现在值中间等）不进入数值；留给外层当噪声跳过。
    break;
  }

  const value = normalizeValue(sign, raw);
  if (!value) return { token: null, next: Math.max(i, start + 1), corrections: 0 };
  const integerPart = value.replace('-', '').split('.')[0];
  if (isGM && integerPart.length > 2) {
    return { token: null, next: i, corrections: 0 };
  }
  return { token: `${addr}${value}`, next: i, corrections };
}

interface Tokenized {
  tokens: string[];
  corrections: number;
  dropped: number;
  /** 没有地址字母、被丢弃的数字片段（如圆弧行里漏读 I 后剩下的 “10.”）。 */
  bareNumbers: string[];
}

/** 从无注释的代码段中切出地址词；保留输入中的空白作为分词边界。 */
function tokenizeBlock(input: string): Tokenized {
  const s = input.toUpperCase();
  const tokens: string[] = [];
  const bareNumbers: string[] = [];
  let corrections = 0;
  let dropped = 0;
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (ADDRESS_LETTER.test(c)) {
      const res = scanWord(s, i);
      if (res.token) {
        tokens.push(res.token);
        corrections += res.corrections;
      } else {
        dropped++;
      }
      if (res.next <= i) i++; else i = res.next;
      continue;
    }
    // 没有地址字母的裸数字片段先记下来，供圆弧中心补字规则使用；其他标点丢弃。
    const bare = s.slice(i).match(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)/);
    if (bare && /[0-9]/.test(bare[0])) {
      bareNumbers.push(bare[0]);
      dropped++;
      i += bare[0].length;
      continue;
    }
    dropped++;
    i++;
  }
  return { tokens, corrections, dropped, bareNumbers };
}

function scoreToConfidence(base: number, corrections: number, removed: number, warnings: number): number {
  return Math.round(clamp(base - Math.min(20, corrections * 2.2) - Math.min(18, removed * 0.7) - warnings * 4, 35, 98));
}

/**
 * 修复点阵屏幕字体常见的地址字母误读（只改代码部分，不动注释）：
 *  - G01 + 被读成 6/C 的下一段 G 代码，如 G01691X → G01G91X；
 *  - G43/G44 后紧跟被读成 2/7 的 Z 地址，如 G43761.68 → G43Z61.68。
 * 这些形态本身不是合法 G 代码（G 后紧跟无地址裸数字 / G43 后无地址数字），
 * 因此只在明确的代码结构中修复。
 */
function repairAddressConfusions(spaced: string): { text: string; corrections: number } {
  let text = spaced;
  let corrections = 0;
  // 行首 G01/G02/G03 的首字母 G 被误读为 0/C（如 001X67 → G01 X67、C03X78 → G03 X78）。
  text = text.replace(/^(?:[0O]{2}|C0?)([123])(?=\s*[A-Z])/, (_match, digit: string) => {
    corrections++;
    return 'G0' + digit;
  });
  // 行首 G 被读成 0 的短 G 代码（如 069; → G69）。
  text = text.replace(/^0([0-9]{1,2})(?![0-9])/, (_match, digits: string) => {
    corrections++;
    return 'G' + digits;
  });
  // G0 移动后的 Z 地址被读成 7 且紧跟数字（如 G0769.095+0.005E → G0Z69.095）。
  text = text.replace(/\bG07(?=[0-9])/g, () => {
    corrections++;
    return 'G0Z';
  });
  // G02/G03 圆弧行里 X 值与下一个数值粘连（漏读 Y 地址）时，按两位小数拆回 Y：
  //   C03 X78.8790.53R-120.00 → G03 X78.87 Y90.53 R-120.00
  //   G03X-88.961-99.67R2.50  → G03 X-88.96 Y-99.67 R2.50
  text = text.replace(/(G0?[23](?!\d)[^\n]*?X[+-]?\d+\.\d{2})1([+-]\d+\.\d+)(?=\s*R)/g, (_match, head: string, y: string) => {
    corrections++;
    return head + ' Y' + y;
  });
  text = text.replace(/(G0?[23](?!\d)[^\n]*?X[+-]?\d+\.\d{2})(\d{2,}\.\d+)(?=\s*R)/g, (_match, head: string, y: string) => {
    corrections++;
    return head + ' Y' + y;
  });
  // X 地址被读成 %（如 G01%-105.50 → G01 X-105.50）。注释已在 splitComments 中剥离，
  // 这里只处理代码部分；行尾 % 在此前已被去掉。
  text = text.replace(/%\s*(?=[+-]?(?:\d|\.\d))/g, () => {
    corrections++;
    return 'X';
  });
  // 坐标语境里的 V 通常是 Y 的误读（如 X0.V-100.70 → X0. Y-100.70），只改代码部分，不动注释。
  text = text.replace(/(^|[^A-Z])V(?=\s*[+-]?(?:\d|\.\d))/g, (_match, prefix: string) => {
    corrections++;
    return prefix + 'Y';
  });
  text = text.replace(/\b(G[0-9]{1,2})([6C])([0-9]{2})(?=[A-Z])/g, (_match, prev: string, _bad: string, digits: string) => {
    corrections++;
    return prev + 'G' + digits;
  });
  const g43 = /^(G4[34])([27])(?=[0-9]*\.)/;
  if (g43.test(text)) {
    text = text.replace(g43, (_match, cmd: string) => cmd + 'Z');
    corrections++;
  }
  return { text, corrections };
}

/**
 * 保守修复圆弧行中被读成裸数字的中心地址：
 *   “G03 X90. Y10. 10. J10.”  → I0. （I 被读成 1）
 *   “G03 X0. Y50. 110. J-10.” → I10.
 * 仅在 G2/G3 行、I 或 J 恰好缺一个、且裸数字以 1 开头并剩余部分仍能构成数值时生效。
 * 不触碰任何已经带地址字母的词；非圆弧行或 I/J 都齐全时一律不动。
 */
function repairArcCenters(tokens: string[], bareNumbers: string[]): { tokens: string[]; fixed: number } {
  const isArc = tokens.some((t) => /^G0?[23](?:\.\d+)?$/.test(t));
  if (!isArc) return { tokens, fixed: 0 };
  let target: 'I' | 'J' | null = null;
  if (!tokens.some((t) => t.startsWith('I'))) target = 'I';
  else if (!tokens.some((t) => t.startsWith('J'))) target = 'J';
  if (!target) return { tokens, fixed: 0 };
  const chosen = bareNumbers.find((b) => /^1(?:\d+(?:\.\d*)?|\.\d+)$/.test(b) && /[0-9]/.test(b.slice(1)));
  if (!chosen) return { tokens, fixed: 0 };
  const token = `${target}${chosen.slice(1)}`;
  const out = tokens.slice();
  if (target === 'I') {
    const jIndex = out.findIndex((t) => t.startsWith('J'));
    if (jIndex >= 0) {
      out.splice(jIndex, 0, token);
    } else {
      // 无 J 时（如整圆 G02 I14.3 F700.）把补回的 I 放在 F/M/S 之前，保持常见代码顺序。
      const feedIndex = out.findIndex((t) => /^[FSM]/.test(t));
      if (feedIndex >= 0) out.splice(feedIndex, 0, token);
      else out.push(token);
    }
  } else {
    out.push(token);
  }
  return { tokens: out, fixed: 1 };
}

/** 清洗单行 OCR 结果。纯函数，无 DOM/网络依赖。 */
export function cleanOcrLine(rawLine: string, tesseractConfidence?: number): CleanLineResult {
  const raw = normalizeWidth(String(rawLine ?? '')).replace(/\r/g, '');
  const baseResult: CleanLineResult = {
    raw: rawLine ?? '',
    code: '',
    valid: false,
    empty: raw.trim().length === 0,
    noiseOnly: false,
    corrections: 0,
    removedChars: 0,
    warnings: [],
    commentOnly: false,
    isHeader: false,
    confidence: 0,
  };
  if (baseResult.empty) return baseResult;

  // '%' 不含字母数字，必须在噪声过滤前处理。
  if (/^%+$/.test(raw.trim())) {
    return {
      ...baseResult,
      code: '%',
      valid: true,
      removedChars: Math.max(0, raw.replace(/\s+/g, '').length - 1),
      isHeader: true,
      confidence: Math.round(clamp(Math.max(tesseractConfidence ?? 0, 96), 0, 100)),
    };
  }

  const { codePart, comments } = splitComments(raw);
  const compact = codePart.replace(/\s+/g, '').toUpperCase();
  let spacedCode = codePart.replace(/\s+/g, ' ').trim().toUpperCase();
  const rawCompact = raw.replace(/\s+/g, '');
  const alnum = /[A-Z0-9\u4e00-\u9fff]/i.test(raw);
  if (!alnum) return { ...baseResult, noiseOnly: true };

  // 二值化图片的圆角/边框有时会被读成 “CC %”；只有字母 + 百分号的行还原为程序起止符。
  if (/^[A-Z]*%+$/.test(compact)) {
    return {
      ...baseResult,
      code: '%',
      valid: true,
      removedChars: Math.max(0, rawCompact.length - 1),
      isHeader: true,
      confidence: scoreToConfidence(86, 0, Math.max(0, rawCompact.length - 1), 0),
    };
  }

  let code = '';
  let corrections = 0;
  let isHeader = false;
  let commentOnly = false;
  let droppedTokens = 0;
  const warnings: string[] = [];
  let blockSkip = false;
  let body = compact;

  if (body.startsWith('/') && body.length > 1) { blockSkip = true; body = body.slice(1); }
  const withoutEob = body.replace(/[*!%]+$/g, '');
  if (spacedCode.startsWith('/')) spacedCode = spacedCode.slice(1);
  let spacedBody = spacedCode.replace(/[*!%]+$/g, '').trim();
  const commentSuffix = comments.length ? comments.map((c) => ` (${c})`).join('') : '';

  // 1) 独立百分号 / 程序结束标记
  if (/^%+$/.test(compact)) {
    code = '%';
    const conf = Math.max(tesseractConfidence ?? 0, 96);
    return { ...baseResult, code, valid: true, corrections: 0, removedChars: Math.max(0, rawCompact.length - code.length), warnings, isHeader: true, confidence: clamp(Math.round(conf), 0, 100) };
  }

  // 2) Okuma 程序头：$O0001.MIN% / O0001.MIN% / SO0001.MIN% / %O0001.MIN%
  const okuma = compact.match(/^%?(?:[$S5])?([O0Q])([0-9OQILSZBGDT]{3,6})[.,]MIN%?$/);
  if (okuma) {
    const fixed = fixProgramDigits(okuma[2]);
    code = `$O${fixed.digits}.MIN${compact.includes('%') ? '%' : ''}`;
    corrections = fixed.corrections;
    return {
      ...baseResult,
      code,
      valid: true,
      corrections,
      removedChars: Math.max(0, rawCompact.length - code.length),
      warnings,
      isHeader: true,
      confidence: scoreToConfidence(95, corrections, 0, 0),
    };
  }

  // 3) 纯程序号行：O0001 / %O0001 / 0001（O 被读成 0）
  const prog = withoutEob.match(/^%?([O0Q])([0-9OQILSZBG]{3,6})$/);
  if (prog) {
    const fixed = fixProgramDigits(prog[2]);
    // 程序号后的括号注释（如 O1001 (BRACKET PLATE)）要保留。
    code = `O${fixed.digits}${commentSuffix}`;
    // 首位 0/Q 是 O 的误读，但不改长度：00001 → O0001。
    corrections = fixed.corrections + (prog[1] === 'O' ? 0 : 1);
    return {
      ...baseResult,
      code,
      valid: true,
      corrections,
      removedChars: Math.max(0, rawCompact.length - code.length),
      warnings,
      isHeader: true,
      confidence: scoreToConfidence(95, corrections, 0, 0),
    };
  }

  // 4) Okuma 流程命令：RTS / CALL <program> [args]
  if (/^RTS$/.test(withoutEob)) {
    code = 'RTS';
    return { ...baseResult, code, valid: true, removedChars: Math.max(0, rawCompact.length - code.length), confidence: 95 };
  }
  const callMatch = compact.match(/^(CALL|CCALL)(.*)$/);
  if (callMatch) {
    const cmd = callMatch[1];
    let rest = callMatch[2].replace(/^[:=]+/, '').replace(/[.,]MIN$/i, '').replace(/[*!%]+$/g, '');
    // CALL 后面的 O 可能被读成 0：0001 或 01234 → O0001 / O1234
    rest = rest.replace(/^0([0-9]{3,5})(?=$|[A-Z])/, (_m, d: string) => 'O' + (d.length === 5 && d.startsWith('0') ? d.slice(1) : d));
    rest = rest.replace(/^Q(?=[0-9OILSZBG]{3,6}(?:$|[A-Z]))/, 'O');
    const scanned = tokenizeBlock(rest);
    // 程序号 O 后紧跟数字时，保留 O 作为地址；tokenizer 已支持。
    const parts = [cmd, ...scanned.tokens];
    code = parts.join(' ');
    corrections = scanned.corrections;
    commentSuffix && (code += commentSuffix);
    return {
      ...baseResult,
      code,
      valid: true,
      corrections,
      removedChars: Math.max(0, rawCompact.length - code.replace(/\s+/g, '').length),
      warnings,
      confidence: scoreToConfidence(94, corrections, 0, 0),
    };
  }

  // 5) 普通 G 代码块（允许没有地址词的纯注释行在后面单独处理）
  if (!/[0-9]/.test(spacedBody)) {
    // 合法 G 代码地址词必然包含数字。纯字母串（“HELLO WORLD”）视为噪声，
    // 避免把 L/I/S/O 之类误修正成一串假地址。带注释的纯文字行仍保留注释。
    if (comments.length) {
      commentOnly = true;
    } else {
      return { ...baseResult, noiseOnly: true };
    }
  } else if (spacedBody) {
    const repaired = repairAddressConfusions(spacedBody);
    spacedBody = repaired.text;
    corrections += repaired.corrections;
    const scanned = tokenizeBlock(spacedBody);
    corrections += scanned.corrections;
    droppedTokens = scanned.dropped;
    if (scanned.tokens.length) {
      const repaired = repairArcCenters(scanned.tokens, scanned.bareNumbers);
      corrections += repaired.fixed;
      droppedTokens = Math.max(0, droppedTokens - repaired.fixed);
      code = (blockSkip ? '/' : '') + repaired.tokens.join(' ');
      // G90 的 0 被读成 9 是常见的高置信度误读（G99 本身也是合法代码，不能自动改）。
      // 仅在没有固定循环/返回平面上下文的行给出核对提示，帮助人工发现。
      const hasG99 = repaired.tokens.some((t) => /^G0*99(?:\.\d+)?$/.test(t));
      const hasCycleOrG98 = repaired.tokens.some((t) => /^G0*(?:7[3-9]|8[1-9]|98)(?:\.\d+)?$/.test(t));
      if (hasG99 && !hasCycleOrG98) {
        warnings.push('检测到 G99 但没有固定循环代码：若此段为绝对坐标模式，请核对是否应为 G90（0 可能被识别成 9）。');
      }
    } else if (comments.length) {
      commentOnly = true;
    } else {
      // 含字母数字但无法构成任何合法地址词：不输出垃圾代码，交给人工校对。
      code = '';
    }
  } else if (comments.length) {
    commentOnly = true;
  }

  if (commentOnly) code = comments.map((c) => `(${c})`).join(' ');
  else code += commentSuffix;

  const valid = code.length > 0;
  const removed = Math.max(0, rawCompact.length - code.replace(/\s+/g, '').length);
  if (!valid) {
    warnings.push(`未识别出有效 G 代码：${raw.trim().slice(0, 48)}`);
  } else if (!commentOnly && !isHeader && removed >= 2 && droppedTokens > 0) {
    warnings.push(`已忽略 ${removed} 个无法归属的字符，请确认没有漏读或误读地址字母。`);
  }
  let confidence: number;
  if (!valid) {
    confidence = 12;
  } else if (commentOnly) {
    confidence = 92;
  } else {
    const estimate = scoreToConfidence(94, corrections, removed, warnings.length);
    if (typeof tesseractConfidence === 'number' && tesseractConfidence >= 0) {
      confidence = Math.round(clamp(Math.min(tesseractConfidence, estimate) - Math.min(corrections * 0.8, 8), 0, 100));
    } else {
      confidence = estimate;
    }
    // 有实际被丢弃的字符（不是单纯的花括号/标点噪声）时压低置信度，
    // 强制在整页结果中进入人工校对提示，避免把漏读地址字母的行当作可信代码。
    if (removed >= 2 && droppedTokens > 0) confidence = Math.min(confidence, 58);
  }
  return {
    ...baseResult,
    code,
    valid,
    corrections,
    removedChars: removed,
    warnings,
    commentOnly,
    confidence,
  };
}

/**
 * 把 Tesseract 的整页文本转成规范程序。
 * tesseractLines 存在时按其行边界/置信度处理，否则按 rawText 的换行拆分。
 */
export function convertOcrText(rawText: string, tesseractLines?: RawOcrLine[]): OcrResult {
  const raw = String(rawText ?? '').replace(/\r\n?/g, '\n');
  const warnings: string[] = [];
  let sourceLines: RawOcrLine[];
  if (tesseractLines && tesseractLines.length > 0) {
    sourceLines = tesseractLines;
  } else {
    sourceLines = raw.split('\n').map((text) => ({ text }));
  }

  const lines: OcrLine[] = [];
  let corrections = 0;
  let removedChars = 0;
  let lowConfidenceCount = 0;
  let weightedSum = 0;
  let weightTotal = 0;
  const validCodes: string[] = [];

  for (let idx = 0; idx < sourceLines.length; idx++) {
    const src = sourceLines[idx];
    const rawLine = String(src.text ?? '');
    const cleaned = cleanOcrLine(rawLine, src.confidence);
    if (cleaned.empty || cleaned.noiseOnly) continue;
    if (!cleaned.code) {
      // 纯注释以外的未成形行，保留在 lines 中供界面标红，但不进入可执行代码。
      if (cleaned.warnings.length === 0) cleaned.warnings.push(`未识别出有效 G 代码：${rawLine.trim().slice(0, 48)}`);
      warnings.push(`第 ${idx + 1} 行：${cleaned.warnings[0]}`);
      lines.push({ text: rawLine, code: '', confidence: 12, bbox: src.bbox, corrections: cleaned.corrections });
      weightedSum += 12;
      weightTotal += 1;
      continue;
    }
    const conf = Math.round(clamp(typeof cleaned.confidence === 'number' ? cleaned.confidence : 80, 0, 100));
    if (!cleaned.isHeader && !cleaned.commentOnly && conf < 60) {
      lowConfidenceCount++;
      warnings.push(`第 ${idx + 1} 行置信度偏低（${conf}%），请对照照片重点核对：${cleaned.code.slice(0, 40)}`);
    }
    corrections += cleaned.corrections;
    removedChars += cleaned.removedChars;
    validCodes.push(cleaned.code);
    lines.push({
      text: rawLine,
      code: cleaned.code,
      confidence: conf,
      bbox: src.bbox,
      corrections: cleaned.corrections,
    });
    const weight = Math.max(1, Math.min(40, cleaned.code.replace(/\s+/g, '').length));
    weightedSum += conf * weight;
    weightTotal += weight;
  }

  const code = validCodes.join('\n');
  if (corrections > 0) {
    warnings.unshift(`已自动修正 ${corrections} 处 OCR 易混字符（O→0、I→1、S→5 等），请对照原图核对尺寸与圆弧参数。`);
  }
  if (!code && raw.trim().length === 0) {
    // 空输入不额外告警。
  } else if (!code) {
    warnings.unshift('未识别到可用的 G 代码。请确认拍摄区域只包含程序文字、文字清晰且方向大致水平。');
  } else if (lowConfidenceCount === 0 && corrections === 0 && weightTotal > 0 && weightedSum / weightTotal < 55) {
    warnings.push('整体识别置信度偏低，建议启用增强/二值化后重试，或逐行校对。');
  }

  const confidence = weightTotal > 0 ? Math.round(weightedSum / weightTotal) : 0;
  return {
    rawText: raw,
    code,
    confidence,
    lines,
    removedChars,
    corrections,
    warnings,
    elapsedMs: 0,
  };
}

/** 导出给测试用的纯辅助函数。 */
export const __test__ = { splitComments, scanWord, tokenizeBlock, canStartNumberedWord, normalizeWidth };
