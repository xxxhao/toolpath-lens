import { detectDialect, getMachineProfile } from './dialects';
import type {
  DialectDetection,
  MachineId,
  MotionKind,
  PlaneId,
  SimDiagnostic,
  SimSeverity,
  SimStats,
  SimulationOptions,
  SimulationResult,
  ToolpathMove,
  Vec3,
  WorkOffsetMap,
} from './types';

type Axis = 'x' | 'y' | 'z';
type MotionCode = 'G0' | 'G1' | 'G2' | 'G3';
type FeedMode = 'G94' | 'G95';

interface Word {
  letter: string;
  value: number;
  raw: string;
}

interface ParsedLine {
  line: number;
  raw: string;
  words: Word[];
  header: boolean;
  programNumber?: number;
  macro?: boolean;
  malformed?: string;
  okumaCall?: boolean;
  callProgram?: number;
  rts?: boolean;
}

interface CycleState {
  code: string;
  initialZ: number;
  rPhysical: number;
  depthPhysical: number;
  qPhysical: number;
  pMs: number;
}

interface CallFrame {
  returnPc: number;
  targetPc: number;
  remaining: number;
  line: number;
  program: number;
}

interface MoveOptions {
  gcode: string;
  isCut: boolean;
  isCycle: boolean;
  cycle?: string;
  points?: Vec3[];
  lengthMm?: number;
  feedOverride?: number;
}

const AXES: Axis[] = ['x', 'y', 'z'];
const AXIS_LETTER: Record<Axis, string> = { x: 'X', y: 'Y', z: 'Z' };
const KNOWN_LETTERS = new Set(['G', 'M', 'N', 'O', 'X', 'Y', 'Z', 'I', 'J', 'K', 'R', 'Q', 'P', 'L', 'F', 'S', 'T', 'H', 'D']);
const UNSUPPORTED_AXIS_LETTERS = new Set(['A', 'B', 'C', 'U', 'V', 'W']);
const CYCLE_GROUP = new Set([73, 74, 76, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89]);
const ZERO: Vec3 = { x: 0, y: 0, z: 0 };
const RAD = Math.PI / 180;

const RAPID_MM_PER_MIN = 12000;
const DEFAULT_FEED_MM_PER_MIN = 600;
const MAX_MOVES = 120000;
const MAX_STEPS = 200000;
const MAX_ARC_SEGMENTS = 2048;
const MAX_CALL_DEPTH = 8;
const MAX_CALL_REPEAT = 9999;
const ARC_CHORD_TOL_MM = 0.02;
const ARC_MAX_STEP_RAD = 5 * RAD;
const STOP_PC = -1;
const EPS = 1e-7;

function vec(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

function copyVec(v: Vec3): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

function dist3(a: Vec3, b: Vec3): number {
  return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
}

function truncateBlock(raw: string): string {
  const text = raw.trim();
  return text.length > 120 ? `${text.slice(0, 119)}…` : text;
}

/** 将单行源程序切成地址字。支持无空格连写、行号、括号注释与分号注释。 */
function parseLine(rawLine: string, lineNumber: number): ParsedLine {
  const raw = rawLine.replace(/\r/g, '').trim();
  let s = raw.toUpperCase();
  if (!s) return { line: lineNumber, raw, words: [], header: false };

  // 括号注释，可嵌套。
  let previous: string;
  do {
    previous = s;
    s = s.replace(/\([^()]*\)/g, ' ');
  } while (s !== previous);
  const openParen = s.indexOf('(');
  if (openParen >= 0) s = s.slice(0, openParen);
  const semicolon = s.indexOf(';');
  if (semicolon >= 0) s = s.slice(0, semicolon);
  s = s.trim();
  if (!s) return { line: lineNumber, raw, words: [], header: false };

  // 可选的程序段跳过标记 /。
  s = s.replace(/^\/\s*/, '');
  let headerMarker = false;
  if (s.startsWith('$')) {
    headerMarker = true;
    s = s.slice(1).trim();
  }
  if (s.startsWith('%')) {
    headerMarker = true;
    s = s.slice(1).trim();
  }
  s = s.replace(/%\s*$/, '').trim();
  if (!s) return { line: lineNumber, raw, words: [], header: headerMarker };

  // Okuma 程序头 Oxxxx 或 Oxxxx.MIN，以及其他控制器的纯 O 程序号行。
  const headerMatch = /^O\s*(\d+)(?:\s*\.\s*[A-Z0-9]+)?$/.exec(s);
  if (headerMatch) {
    return { line: lineNumber, raw, words: [], header: true, programNumber: Number(headerMatch[1]) };
  }

  // 行尾/行中的 % 作为程序段结束符忽略。
  s = s.replace(/%/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return { line: lineNumber, raw, words: [], header: headerMarker };

  // 宏程序/变量表达式不在模拟器范围内，跳过整行但继续后续解析。
  if (
    /[#=\[\]]/.test(s) ||
    /\b(IF|GOTO|WHILE|ENDWHILE|END|DO|G65)\b/.test(s) ||
    /\b(GOTO|G65)\s*[+-]?\d+/.test(s)
  ) {
    return { line: lineNumber, raw, words: [], header: false, macro: true };
  }

  // Okuma CALL / RTS 是行命令，不是地址字。
  if (/^CALL\b/.test(s)) {
    const cm = /\bO\s*(\d+)/.exec(s);
    return {
      line: lineNumber,
      raw,
      words: [],
      header: false,
      okumaCall: true,
      callProgram: cm ? Number(cm[1]) : undefined,
    };
  }
  if (/^RTS\b/.test(s)) {
    return { line: lineNumber, raw, words: [], header: false, rts: true };
  }

  const words: Word[] = [];
  const wordPattern = /([A-Z])\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))/g;
  let match: RegExpExecArray | null;
  while ((match = wordPattern.exec(s)) !== null) {
    words.push({ letter: match[1], value: Number(match[2]), raw: match[0].replace(/\s+/g, '') });
  }
  const leftover = s.replace(wordPattern, ' ').replace(/\s+/g, '');
  return {
    line: lineNumber,
    raw,
    words,
    header: false,
    malformed: leftover || undefined,
  };
}

class Simulator {
  private readonly code: string;
  private readonly machine: MachineId;
  private readonly detection: DialectDetection;
  private readonly lines: ParsedLine[];
  private readonly programMap = new Map<number, number>();
  private readonly diagnostics: SimDiagnostic[] = [];
  private readonly diagnosed = new Set<string>();
  private readonly moves: ToolpathMove[] = [];
  private readonly workOffsets: Record<number, Vec3> = {};
  private readonly usedTools = new Set<number>();
  private readonly stack: CallFrame[] = [];

  private machinePos: Vec3 = vec(0, 0, 0);
  private local: Vec3 = vec(0, 0, 0);
  private activeOffsetIndex = 1;
  private scale = 1;
  private unit = 1;
  private distanceMode: 'G90' | 'G91' = 'G90';
  private motionMode: MotionCode = 'G0';
  private plane: PlaneId = 'G17';
  private feedMode: FeedMode = 'G94';
  private feedPerMin = 0;
  private feedPerRev = 0;
  private spindleRpm = 0;
  private spindleOn = false;
  private tool = 0;
  private toolLengthComp = 0;
  private cutterComp: 'G40' | 'G41' | 'G42' = 'G40';
  private returnMode: 'G98' | 'G99' = 'G98';
  private cycle: CycleState | undefined;
  private coordTransformActive = false;
  private dwellSec = 0;
  private cycleHoles = 0;
  private steps = 0;
  private programEnd: SimStats['programEnd'] = null;
  private aborted = false;
  private blockedPc: number | null = null;
  private source: 'selected' | 'auto' = 'auto';

  constructor(code: string, options: SimulationOptions, machine: MachineId, detection: DialectDetection) {
    this.code = code.replace(/\r\n?/g, '\n');
    this.machine = machine;
    this.detection = detection;

    const sourceLines = this.code.split('\n');
    this.lines = sourceLines.map((line, index) => parseLine(line, index + 1));
    this.lines.forEach((line, index) => {
      if (line.programNumber !== undefined) this.programMap.set(line.programNumber, index);
    });

    this.loadOffsets(options.offsets);
    const firstOffset = this.getOffset(1);
    // 初始时机床位于当前默认工件坐标系 G54 的零点，对应绘图坐标 (0,0,0)。
    this.machinePos = copyVec(firstOffset);
  }

  private loadOffsets(offsets: WorkOffsetMap | undefined): void {
    for (let index = 1; index <= 6; index += 1) this.workOffsets[index] = vec(0, 0, 0);
    if (!offsets) return;
    const keys: Array<keyof WorkOffsetMap> = ['G54', 'G55', 'G56', 'G57', 'G58', 'G59'];
    keys.forEach((key, index) => {
      const value = offsets[key];
      if (value) this.workOffsets[index + 1] = vec(Number(value.x) || 0, Number(value.y) || 0, Number(value.z) || 0);
    });
  }

  private getOffset(index: number): Vec3 {
    return this.workOffsets[index] ?? ZERO;
  }

  private currentPlot(): Vec3 {
    const offset = this.getOffset(this.activeOffsetIndex);
    return vec(
      this.machinePos.x - offset.x - this.local.x,
      this.machinePos.y - offset.y - this.local.y,
      this.machinePos.z - offset.z - this.local.z,
    );
  }

  private setPlotPosition(target: Vec3): void {
    const offset = this.getOffset(this.activeOffsetIndex);
    this.machinePos = vec(
      offset.x + this.local.x + target.x,
      offset.y + this.local.y + target.y,
      offset.z + this.local.z + target.z,
    );
  }

  private currentProgram(): Vec3 {
    const plot = this.currentPlot();
    return vec(plot.x / this.scale, plot.y / this.scale, plot.z / this.scale);
  }

  private diagnose(severity: SimSeverity, code: string, message: string, line: number, hint?: string): void {
    if (this.diagnostics.length >= 300) return;
    const key = `${severity}:${code}:${severity === 'error' ? line : ''}`;
    if (this.diagnosed.has(key)) return;
    this.diagnosed.add(key);
    this.diagnostics.push({
      id: `D${this.diagnostics.length + 1}`,
      severity,
      code,
      message,
      line: line > 0 ? line : 0,
      hint,
    });
  }

  private error(code: string, message: string, line: number, hint?: string): void {
    this.diagnose('error', code, message, line, hint);
  }

  private warn(code: string, message: string, line = 0, hint?: string): void {
    this.diagnose('warning', code, message, line, hint);
  }

  private info(code: string, message: string, line = 0, hint?: string): void {
    this.diagnose('info', code, message, line, hint);
  }

  private rawLineCount(): number {
    return this.code.trim().length === 0 ? 0 : this.code.split('\n').length;
  }

  private effectiveFeed(line: number): number {
    if (this.feedMode === 'G94') {
      if (this.feedPerMin > 0) return this.feedPerMin;
      this.warn('FEED_NOT_SET', `切削进给 F 未设置或为 0，按 ${DEFAULT_FEED_MM_PER_MIN} mm/min 估算`, line, '请在切削程序段或之前指定有效的 F 值。');
      return DEFAULT_FEED_MM_PER_MIN;
    }
    if (this.feedPerRev > 0) {
      if (this.spindleRpm > 0 && this.spindleOn) return this.feedPerRev * this.spindleRpm;
      this.warn('G95_NO_SPINDLE', `G95 每转进给缺少有效的主轴转速/转向，按 ${DEFAULT_FEED_MM_PER_MIN} mm/min 估算`, line, 'G95 模式请先用 S 指定转速并执行 M03/M04。');
      return DEFAULT_FEED_MM_PER_MIN;
    }
    this.warn('FEED_NOT_SET', `切削进给 F 未设置或为 0，按 ${DEFAULT_FEED_MM_PER_MIN} mm/min 估算`, line, '请在切削程序段或之前指定有效的 F 值。');
    return DEFAULT_FEED_MM_PER_MIN;
  }

  private emitMove(
    pl: ParsedLine,
    kind: MotionKind,
    start: Vec3,
    end: Vec3,
    options: MoveOptions,
  ): void {
    if (this.aborted) return;
    const points = options.points ?? [copyVec(start), copyVec(end)];
    let length = options.lengthMm ?? dist3(start, end);
    if (options.lengthMm === undefined && points.length > 2 && kind === 'arc') {
      // 弧形少于整圆时由调用者传入弧长；此兜底仅用于采样折线长度。
      length = 0;
      for (let i = 1; i < points.length; i += 1) length += dist3(points[i - 1], points[i]);
    }
    if (!(length > 1e-9)) return;
    if (this.moves.length >= MAX_MOVES) {
      this.warn('MOVE_LIMIT', `刀路运动数超过安全上限 ${MAX_MOVES}，后续程序段已停止仿真`, pl.line);
      this.aborted = true;
      return;
    }
    const rapid = kind === 'rapid';
    const rate = rapid ? RAPID_MM_PER_MIN : (options.feedOverride ?? this.effectiveFeed(pl.line));
    const safeRate = Number.isFinite(rate) && rate > 0 ? rate : DEFAULT_FEED_MM_PER_MIN;
    const durationSec = rapid ? length / (RAPID_MM_PER_MIN / 60) : length / (safeRate / 60);
    this.moves.push({
      id: this.moves.length,
      kind,
      line: pl.line,
      block: truncateBlock(pl.raw),
      start: copyVec(start),
      end: copyVec(end),
      points,
      tool: this.tool,
      spindle: this.spindleRpm,
      feed: rapid ? 0 : safeRate,
      plane: this.plane,
      gcode: options.gcode,
      isCut: options.isCut,
      isCycle: options.isCycle,
      durationSec,
      lengthMm: length,
      cycle: options.cycle,
    });
  }

  private hasAxisWord(words: Map<string, Word>): boolean {
    return words.has('X') || words.has('Y') || words.has('Z');
  }

  private hasArcGeometry(words: Map<string, Word>): boolean {
    return words.has('I') || words.has('J') || words.has('K') || words.has('R');
  }

  /** 按当前距模式把 X/Y/Z 地址字换算成工件坐标（mm，已含缩放）。 */
  private targetFromWords(words: Map<string, Word>): Vec3 {
    const start = this.currentPlot();
    const startProgram = vec(start.x / this.scale, start.y / this.scale, start.z / this.scale);
    const target = copyVec(start);
    for (const axis of AXES) {
      const word = words.get(AXIS_LETTER[axis]);
      if (!word) continue;
      const value = word.value * this.unit;
      const programValue = this.distanceMode === 'G90' ? value : startProgram[axis] + value;
      target[axis] = programValue * this.scale;
    }
    return target;
  }

  private doReferenceReturn(pl: ParsedLine, words: Map<string, Word>): void {
    const off = this.getOffset(this.activeOffsetIndex);
    const start = this.currentPlot();
    const selected: Axis[] = this.hasAxisWord(words) ? AXES.filter((axis) => words.has(AXIS_LETTER[axis])) : AXES;
    const startProgram = this.currentProgram();
    const intermediate = copyVec(start);

    for (const axis of selected) {
      const word = words.get(AXIS_LETTER[axis]);
      const value = word ? word.value * this.unit : 0;
      const programValue = word
        ? this.distanceMode === 'G90'
          ? value
          : startProgram[axis] + value
        : startProgram[axis];
      intermediate[axis] = programValue * this.scale;
    }

    // 1) 快速移动到中间点（按当前工件坐标/缩放）。
    if (dist3(start, intermediate) > 1e-9) {
      this.emitMove(pl, 'rapid', start, intermediate, { gcode: 'G00', isCut: false, isCycle: false });
    }
    this.setPlotPosition(intermediate);

    // 2) 再从中间点返回机床参考点（各选中轴的机械坐标为 0）。
    const beforeRef = this.currentPlot();
    const newMachine = copyVec(this.machinePos);
    for (const axis of selected) newMachine[axis] = 0;
    this.machinePos = newMachine;
    const afterRef = this.currentPlot();
    if (dist3(beforeRef, afterRef) > 1e-9) {
      this.emitMove(pl, 'rapid', beforeRef, afterRef, { gcode: 'G00', isCut: false, isCycle: false });
    }
    // 展示参考点对应的机械位置（上面已更新）。
    void off;
  }

  private doMachineCoordinateMove(pl: ParsedLine, words: Map<string, Word>): void {
    const start = this.currentPlot();
    if (!this.hasAxisWord(words)) {
      this.error('G53_MISSING_AXIS', 'G53 机床坐标移动缺少 X/Y/Z 目标轴', pl.line, '例如 G53 G00 Z0.；G53 不读取工件偏置。');
      return;
    }
    const newMachine = copyVec(this.machinePos);
    for (const axis of AXES) {
      const word = words.get(AXIS_LETTER[axis]);
      if (word) newMachine[axis] = word.value * this.unit;
    }
    this.machinePos = newMachine;
    const target = this.currentPlot();
    if (dist3(start, target) > 1e-9) {
      this.emitMove(pl, 'rapid', start, target, { gcode: 'G00', isCut: false, isCycle: false });
    }
  }

  private executeRegularMotion(pl: ParsedLine, words: Map<string, Word>, explicit: MotionCode | null): void {
    const mode = this.motionMode;
    if (mode === 'G2' || mode === 'G3') {
      this.executeArc(pl, words, mode);
      return;
    }
    if (!this.hasAxisWord(words)) {
      if (explicit === 'G2' || explicit === 'G3') {
        this.error('ARC_NO_GEOMETRY', `${explicit} 圆弧程序段缺少 R 或 I/J/K 参数`, pl.line, '圆弧至少需要 R，或 I/J/K 圆心增量。');
      }
      return;
    }
    const start = this.currentPlot();
    const target = this.targetFromWords(words);
    const dx = target.x - start.x;
    const dy = target.y - start.y;
    const dz = target.z - start.z;
    const length = Math.hypot(dx, dy, dz);
    if (length <= 1e-9) return;

    if (mode === 'G0') {
      this.emitMove(pl, 'rapid', start, target, { gcode: 'G00', isCut: false, isCycle: false });
    } else {
      const kind: MotionKind = Math.hypot(dx, dy) < 1e-5 && dz < 0 ? 'plunge' : 'linear';
      this.emitMove(pl, kind, start, target, { gcode: 'G01', isCut: true, isCycle: false });
    }
    this.setPlotPosition(target);
  }

  private sweepAngle(
    cu: number,
    cv: number,
    su: number,
    sv: number,
    eu: number,
    ev: number,
    direction: 1 | -1,
    closed: boolean,
  ): number {
    if (closed) return direction * Math.PI * 2;
    const a0 = Math.atan2(sv - cv, su - cu);
    const a1 = Math.atan2(ev - cv, eu - cu);
    let delta = a1 - a0;
    if (direction > 0) {
      while (delta <= 1e-9) delta += Math.PI * 2;
    } else {
      while (delta >= -1e-9) delta -= Math.PI * 2;
    }
    return delta;
  }

  private executeArc(pl: ParsedLine, words: Map<string, Word>, mode: 'G2' | 'G3'): void {
    const start = this.currentPlot();
    const target = this.targetFromWords(words);
    const plane = this.plane;
    const [uA, vA, nA]: [Axis, Axis, Axis] =
      plane === 'G17' ? ['x', 'y', 'z'] : plane === 'G18' ? ['z', 'x', 'y'] : ['y', 'z', 'x'];
    const su = start[uA];
    const sv = start[vA];
    const eu = target[uA];
    const ev = target[vA];
    const dir: 1 | -1 = mode === 'G2' ? -1 : 1;
    const unitScale = this.unit * this.scale;

    const hasI = words.has('I');
    const hasJ = words.has('J');
    const hasK = words.has('K');
    const hasCenter = hasI || hasJ || hasK;
    const rWord = words.get('R');
    let cu = 0;
    let cv = 0;
    let radius = 0;
    let sweep = 0;

    if (hasCenter) {
      if (rWord) {
        this.error('ARC_R_AND_IJK', `${mode} 圆弧同时指定了 R 与 I/J/K，无法确定圆心`, pl.line, '请只保留 R 或 I/J/K 其中一种编程方式。');
        return;
      }
      const i = (words.get('I')?.value ?? 0) * unitScale;
      const j = (words.get('J')?.value ?? 0) * unitScale;
      const k = (words.get('K')?.value ?? 0) * unitScale;
      let offU = i;
      let offV = j;
      if (plane === 'G18') {
        offU = k;
        offV = i;
      } else if (plane === 'G19') {
        offU = j;
        offV = k;
      }
      cu = su + offU;
      cv = sv + offV;
      radius = Math.hypot(su - cu, sv - cv);
      if (!(radius > 1e-6)) {
        this.error('ARC_ZERO_RADIUS', `${mode} 圆弧半径为零：I/J/K 相对起点偏移为零`, pl.line, '请检查 I/J/K 数值；整圆需要非零圆心偏移。');
        return;
      }
      const endRadius = Math.hypot(eu - cu, ev - cv);
      const tolerance = Math.max(0.02, radius * 0.002);
      if (Math.abs(endRadius - radius) > tolerance) {
        this.error(
          'ARC_RADIUS_MISMATCH',
          `${mode} 圆弧终点半径不一致：起点 R=${radius.toFixed(3)} mm，终点 R=${endRadius.toFixed(3)} mm`,
          pl.line,
          '请检查 X/Y/Z 终点与 I/J/K 圆心。',
        );
        return;
      }
      const closed = Math.hypot(eu - su, ev - sv) < 1e-6;
      sweep = this.sweepAngle(cu, cv, su, sv, eu, ev, dir, closed);
    } else if (rWord) {
      const rSigned = rWord.value * unitScale;
      const rAbs = Math.abs(rSigned);
      if (!(rAbs > 1e-6)) {
        this.error('ARC_BAD_RADIUS', `${mode} 圆弧半径 R 为零或无效`, pl.line, 'R 必须为非零数值；负值表示大于 180° 的长弧。');
        return;
      }
      const chord = Math.hypot(eu - su, ev - sv);
      if (chord < 1e-6) {
        this.error('ARC_FULL_CIRCLE_R', `${mode} 圆弧起点和终点重合时不能用 R 编程整圆`, pl.line, '整圆请使用非零 I/J/K 圆心偏移。');
        return;
      }
      const tolerance = Math.max(0.02, rAbs * 0.002);
      if (chord > 2 * rAbs + tolerance) {
        this.error(
          'ARC_BAD_RADIUS',
          `${mode} 圆弧半径 R=${rAbs.toFixed(3)} mm 过小：弦长 ${chord.toFixed(3)} mm 大于直径 ${(2 * rAbs).toFixed(3)} mm`,
          pl.line,
          '请增大 R，或检查起点/终点坐标。',
        );
        return;
      }
      const half = Math.min(chord / 2, rAbs);
      const h = Math.sqrt(Math.max(0, rAbs * rAbs - half * half));
      const mx = (su + eu) / 2;
      const my = (sv + ev) / 2;
      const ux = (eu - su) / chord;
      const uy = (ev - sv) / chord;
      const px = -uy;
      const py = ux;
      const candidates = [
        { u: mx + px * h, v: my + py * h },
        { u: mx - px * h, v: my - py * h },
      ];
      const options = candidates.map((center) => ({
        ...center,
        sweep: this.sweepAngle(center.u, center.v, su, sv, eu, ev, dir, false),
      }));
      const chosen =
        rSigned > 0
          ? options.find((o) => Math.abs(o.sweep) <= Math.PI + 1e-7) ?? options[0]
          : options.find((o) => Math.abs(o.sweep) >= Math.PI - 1e-7) ?? options[0];
      cu = chosen.u;
      cv = chosen.v;
      radius = rAbs;
      sweep = chosen.sweep;
    } else {
      this.error('ARC_NO_GEOMETRY', `${mode} 圆弧程序段缺少 R 或 I/J/K 参数`, pl.line, '圆弧至少需要 R，或 I/J/K 圆心增量。');
      return;
    }

    const absSweep = Math.abs(sweep);
    const safeRadius = Math.max(radius, 1e-9);
    const chordStep = 2 * Math.acos(Math.max(-1, Math.min(1, 1 - ARC_CHORD_TOL_MM / safeRadius)));
    const step = Math.min(ARC_MAX_STEP_RAD, chordStep > 1e-4 ? chordStep : ARC_MAX_STEP_RAD);
    // 减 1e-9 防止 12.000000000000002 被多算成一段，从而保证对称弧的顶点被采到。
    let segments = Math.max(1, Math.ceil(absSweep / step - 1e-9));
    if (!Number.isFinite(segments) || segments > MAX_ARC_SEGMENTS) segments = MAX_ARC_SEGMENTS;

    const a0 = Math.atan2(sv - cv, su - cu);
    const startN = start[nA];
    const endN = target[nA];
    const points: Vec3[] = [];
    for (let i = 0; i <= segments; i += 1) {
      const t = i / segments;
      const angle = a0 + sweep * t;
      const point = copyVec(start);
      point[uA] = cu + radius * Math.cos(angle);
      point[vA] = cv + radius * Math.sin(angle);
      point[nA] = startN + (endN - startN) * t;
      if (i === 0) {
        points.push(copyVec(start));
      } else if (i === segments) {
        points.push(copyVec(target));
      } else {
        points.push(point);
      }
    }
    const arcLength = Math.hypot(radius * absSweep, endN - startN);
    this.emitMove(pl, 'arc', start, target, {
      gcode: mode === 'G2' ? 'G02' : 'G03',
      isCut: true,
      isCycle: false,
      points,
      lengthMm: arcLength,
    });
    this.setPlotPosition(target);
  }

  private cycleRapidTo(pl: ParsedLine, code: string, x: number, y: number, z: number): void {
    const start = this.currentPlot();
    const target = vec(x, y, z);
    if (dist3(start, target) > 1e-9) {
      this.emitMove(pl, 'rapid', start, target, { gcode: code, isCut: false, isCycle: true, cycle: code });
    }
    this.setPlotPosition(target);
  }

  private cycleFeedTo(pl: ParsedLine, code: string, x: number, y: number, z: number): void {
    const start = this.currentPlot();
    const target = vec(x, y, z);
    const dx = target.x - start.x;
    const dy = target.y - start.y;
    const dz = target.z - start.z;
    if (Math.hypot(dx, dy, dz) <= 1e-9) return;
    const kind: MotionKind = Math.hypot(dx, dy) < 1e-5 && dz < 0 ? 'plunge' : 'linear';
    this.emitMove(pl, kind, start, target, { gcode: code, isCut: true, isCycle: true, cycle: code });
    this.setPlotPosition(target);
  }

  private executeCycleHole(pl: ParsedLine, state: CycleState, hx: number, hy: number): void {
    const code = state.code;
    const { initialZ, rPhysical, depthPhysical, qPhysical, pMs } = state;
    const returnZ = this.returnMode === 'G98' ? initialZ : rPhysical;
    const startZ = this.currentPlot().z;

    // 定位到孔位（当前高度），再快速到 R 平面。
    this.cycleRapidTo(pl, code, hx, hy, startZ);
    this.cycleRapidTo(pl, code, hx, hy, rPhysical);

    const dwell = (ms: number): void => {
      if (ms > 0) this.dwellSec += ms / 1000;
    };

    if (code === 'G81' || code === 'G82') {
      this.cycleFeedTo(pl, code, hx, hy, depthPhysical);
      if (code === 'G82') dwell(pMs);
      this.cycleRapidTo(pl, code, hx, hy, returnZ);
    } else if (code === 'G83') {
      const pecks = this.peckCount(rPhysical, depthPhysical, qPhysical, pl);
      if (!pecks) return;
      const clearance = Math.min(0.5, Math.max(0.05, qPhysical * 0.5));
      let previousBottom = rPhysical;
      for (let k = 1; k <= pecks; k += 1) {
        const bottom = k === pecks ? depthPhysical : Math.max(depthPhysical, rPhysical - k * qPhysical);
        if (k > 1 && bottom < previousBottom - 1e-9) {
          const approach = Math.min(rPhysical, previousBottom + clearance);
          this.cycleRapidTo(pl, code, hx, hy, approach);
        }
        this.cycleFeedTo(pl, code, hx, hy, bottom);
        previousBottom = bottom;
        if (k < pecks) this.cycleRapidTo(pl, code, hx, hy, rPhysical);
      }
      this.cycleRapidTo(pl, code, hx, hy, returnZ);
    } else if (code === 'G73') {
      const pecks = this.peckCount(rPhysical, depthPhysical, qPhysical, pl);
      if (!pecks) return;
      const clearance = Math.min(0.5, Math.max(0.05, qPhysical * 0.5));
      let previousBottom = rPhysical;
      for (let k = 1; k <= pecks; k += 1) {
        const bottom = k === pecks ? depthPhysical : Math.max(depthPhysical, rPhysical - k * qPhysical);
        if (k > 1) {
          this.cycleRapidTo(pl, code, hx, hy, previousBottom + clearance);
          this.cycleRapidTo(pl, code, hx, hy, previousBottom);
        }
        this.cycleFeedTo(pl, code, hx, hy, bottom);
        previousBottom = bottom;
      }
      this.cycleRapidTo(pl, code, hx, hy, returnZ);
    } else if (code === 'G84' || code === 'G74') {
      this.cycleFeedTo(pl, code, hx, hy, depthPhysical);
      this.cycleFeedTo(pl, code, hx, hy, rPhysical);
      if (Math.abs(returnZ - rPhysical) > 1e-9) this.cycleRapidTo(pl, code, hx, hy, returnZ);
    } else if (code === 'G85') {
      this.cycleFeedTo(pl, code, hx, hy, depthPhysical);
      this.cycleFeedTo(pl, code, hx, hy, rPhysical);
      if (Math.abs(returnZ - rPhysical) > 1e-9) this.cycleRapidTo(pl, code, hx, hy, returnZ);
    } else if (code === 'G89') {
      this.cycleFeedTo(pl, code, hx, hy, depthPhysical);
      dwell(pMs);
      this.cycleFeedTo(pl, code, hx, hy, rPhysical);
      if (Math.abs(returnZ - rPhysical) > 1e-9) this.cycleRapidTo(pl, code, hx, hy, returnZ);
    } else if (code === 'G86' || code === 'G88') {
      this.cycleFeedTo(pl, code, hx, hy, depthPhysical);
      this.cycleRapidTo(pl, code, hx, hy, returnZ);
    } else if (code === 'G76') {
      this.info('G76_SIMPLIFIED', 'G76 精细镗孔按“进给到底 + 快速退回”简化模拟（未模拟主轴准停/让刀）', pl.line);
      this.cycleFeedTo(pl, code, hx, hy, depthPhysical);
      this.cycleRapidTo(pl, code, hx, hy, returnZ);
    } else if (code === 'G87') {
      this.info('G87_SIMPLIFIED', 'G87 反镗循环按“快速到底 + 向上进给到 R 平面”简化模拟', pl.line);
      this.cycleRapidTo(pl, code, hx, hy, depthPhysical);
      this.cycleFeedTo(pl, code, hx, hy, rPhysical);
      if (Math.abs(returnZ - rPhysical) > 1e-9) this.cycleRapidTo(pl, code, hx, hy, returnZ);
    } else {
      this.cycleFeedTo(pl, code, hx, hy, depthPhysical);
      this.cycleRapidTo(pl, code, hx, hy, returnZ);
    }
    // 确保最终位置与返回平面一致（即使最后一个动作因零距离未发出 move）。
    this.setPlotPosition(vec(hx, hy, returnZ));
  }

  private peckCount(rPhysical: number, depthPhysical: number, qPhysical: number, pl: ParsedLine): number {
    const remaining = rPhysical - depthPhysical;
    if (!(remaining > 1e-9) || !(qPhysical > 0)) {
      this.error('CYCLE_MISSING_Q', `${this.cycle?.code ?? '固定循环'} 缺少有效的 Q 每次切深`, pl.line, 'G73/G83 需要 Q>0；请检查 Q 值。');
      return 0;
    }
    let pecks = Math.max(1, Math.ceil(remaining / qPhysical - 1e-9));
    if (pecks > 2000) {
      this.warn('PECK_LIMIT', `啄钻次数超过 2000，已限制为 2000 次（Q 可能过小）`, pl.line);
      pecks = 2000;
    }
    return pecks;
  }

  private executeCycleBlock(pl: ParsedLine, code: string, words: Map<string, Word>): void {
    if (this.plane !== 'G17') {
      this.warn('CYCLE_PLANE', `${code} 固定循环仅支持 G17（XY 平面、沿 Z）；当前 ${this.plane} 已跳过该循环`, pl.line, '孔加工循环请先使用 G17；G18/G19 循环未建模。');
      this.cycle = undefined;
      return;
    }

    const existing = this.cycle && this.cycle.code === code ? this.cycle : undefined;
    const initialZ = existing ? existing.initialZ : this.currentPlot().z;
    const unitScale = this.unit * this.scale;
    const rWord = words.get('R');
    const zWord = words.get('Z');
    let rPhysical: number;
    if (rWord) {
      rPhysical = this.distanceMode === 'G90' ? rWord.value * unitScale : initialZ + rWord.value * unitScale;
    } else if (existing) {
      rPhysical = existing.rPhysical;
    } else {
      this.error('CYCLE_MISSING_R', `${code} 固定循环首次出现时缺少 R 平面`, pl.line, '请在循环第一行指定 R（G90 为绝对 Z，G91 为相对初始平面）。');
      return;
    }

    let depthPhysical: number;
    if (zWord) {
      depthPhysical =
        this.distanceMode === 'G90' ? zWord.value * unitScale : rPhysical + zWord.value * unitScale;
    } else if (existing) {
      if (this.distanceMode === 'G91' && rWord) {
        depthPhysical = rPhysical + (existing.depthPhysical - existing.rPhysical);
      } else {
        depthPhysical = existing.depthPhysical;
      }
    } else {
      this.error('CYCLE_MISSING_Z', `${code} 固定循环首次出现时缺少 Z 孔底深度`, pl.line, '请在循环第一行指定 Z（G90 为绝对 Z，G91 为相对 R 平面的增量）。');
      return;
    }

    const qWord = words.get('Q');
    const qPhysical = qWord ? Math.abs(qWord.value) * unitScale : existing ? existing.qPhysical : 0;
    if ((code === 'G73' || code === 'G83') && !(qPhysical > 0)) {
      this.error('CYCLE_MISSING_Q', `${code} 缺少有效的 Q 每次切深`, pl.line, '请指定正数 Q（G90/G91 下均按每层切深，单位与程序一致）。');
      return;
    }
    const pWord = words.get('P');
    const pMs = pWord ? Math.max(0, pWord.value) : existing ? existing.pMs : 0;
    const dWord = words.get('D');
    void dWord;
    void words.get('S');

    const nextState: CycleState = {
      code,
      initialZ,
      rPhysical,
      depthPhysical,
      qPhysical,
      pMs,
    };
    this.cycle = nextState;

    const base = this.currentPlot();
    const dx = words.has('X') ? words.get('X')!.value * unitScale : 0;
    const dy = words.has('Y') ? words.get('Y')!.value * unitScale : 0;
    let hx = base.x + (this.distanceMode === 'G91' || words.has('X') ? dx : 0);
    let hy = base.y + (this.distanceMode === 'G91' || words.has('Y') ? dy : 0);
    if (this.distanceMode === 'G90') {
      if (words.has('X')) hx = words.get('X')!.value * unitScale;
      if (words.has('Y')) hy = words.get('Y')!.value * unitScale;
    }

    let repeats = 1;
    const lWord = words.get('L');
    if (lWord) {
      const rawRepeat = Math.max(1, Math.trunc(lWord.value));
      repeats = Math.min(MAX_CALL_REPEAT, rawRepeat);
      if (rawRepeat > MAX_CALL_REPEAT) this.warn('CYCLE_REPEAT_CAPPED', `固定循环 L 次数超过 ${MAX_CALL_REPEAT}，已截断`, pl.line);
    }
    if (repeats > 1 && this.distanceMode === 'G90') {
      this.warn('CYCLE_L_ABSOLUTE', `${code} 在 G90 下 L 重复不会产生孔位偏移，按单次执行`, pl.line, '需要阵列孔时请用 G91 增量孔位，或逐行写出孔坐标。');
      repeats = 1;
    }

    for (let rep = 0; rep < repeats; rep += 1) {
      const currentHx = hx + dx * rep;
      const currentHy = hy + dy * rep;
      this.executeCycleHole(pl, nextState, currentHx, currentHy);
      this.cycleHoles += 1;
      if (this.aborted) break;
    }
    void base;
  }

  private callSubprogram(
    programNumber: number,
    repeatCount: number,
    line: number,
    currentPc: number,
    externalMissingIsWarning: boolean,
  ): number | null {
    const target = this.programMap.get(programNumber);
    if (target === undefined) {
      if (externalMissingIsWarning) {
        this.warn('M198_EXTERNAL', `M198 调用的子程序 O${programNumber} 不在当前文本中，已跳过（未加载外部文件）`, line, '请把被调用子程序一并粘贴到当前文件，或改用 M98 调用文本内 O 程序。');
      } else {
        this.error('SUBPROGRAM_NOT_FOUND', `找不到被调用的子程序 O${programNumber}`, line, '请确认文件中存在 O${programNumber} 程序号，且与调用号一致。');
      }
      return null;
    }
    if (this.stack.length >= MAX_CALL_DEPTH) {
      this.error('SUBPROGRAM_RECURSION', `子程序调用嵌套超过 ${MAX_CALL_DEPTH} 层，已中止该调用`, line, '请检查 O${programNumber} 是否递归调用自身或形成循环调用。');
      return null;
    }
    let repeats = Math.trunc(repeatCount || 1);
    if (!Number.isFinite(repeats) || repeats < 1) repeats = 1;
    if (repeats > MAX_CALL_REPEAT) {
      this.warn('CALL_REPEAT_CAPPED', `子程序重复次数 L 超过 ${MAX_CALL_REPEAT}，已截断`, line);
      repeats = MAX_CALL_REPEAT;
    }
    this.stack.push({ returnPc: currentPc + 1, targetPc: target, remaining: repeats, line, program: programNumber });
    return target;
  }

  private doReturn(kind: 'M99' | 'RTS'): number {
    const frame = this.stack[this.stack.length - 1];
    if (!frame) {
      this.programEnd = kind;
      return STOP_PC;
    }
    if (frame.remaining > 1) {
      frame.remaining -= 1;
      return frame.targetPc;
    }
    this.stack.pop();
    return frame.returnPc;
  }

  private executeLine(pl: ParsedLine, pc: number): number | null {
    if (pl.header) return null;
    if (pl.macro) {
      this.warn('MACRO_UNSUPPORTED', '检测到宏程序/变量表达式，已跳过该行（未执行）', pl.line, '本模拟器不支持 # 变量、IF/GOTO、WHILE、G65 宏调用；请展开或删除宏。');
      return null;
    }
    if (pl.rts) {
      if (this.machine !== 'okuma') {
        this.warn('RTS_UNSUPPORTED', 'RTS 是 Okuma OSP 子程序返回命令；当前非 Okuma 方言，已忽略', pl.line);
        return null;
      }
      return this.doReturn('RTS');
    }
    if (pl.okumaCall) {
      if (this.machine !== 'okuma') {
        this.warn('CALL_UNSUPPORTED', 'CALL 子程序调用仅在 Okuma OSP 方言下启用，已忽略该行', pl.line);
        return null;
      }
      if (pl.callProgram === undefined || !(pl.callProgram > 0)) {
        this.error('CALL_MISSING_PROGRAM', 'CALL 命令缺少子程序号 Oxxxx', pl.line, '例如 CALL O4002。');
        return null;
      }
      return this.callSubprogram(pl.callProgram, 1, pl.line, pc, false);
    }
    if (pl.words.length === 0) {
      if (pl.malformed) this.warn('MALFORMED_TEXT', `无法识别的程序文本 “${pl.malformed}”，已忽略`, pl.line);
      return null;
    }

    const words = new Map<string, Word>();
    for (const word of pl.words) words.set(word.letter, word);
    const gWords = pl.words.filter((w) => w.letter === 'G');
    const mWords = pl.words.filter((w) => w.letter === 'M');
    const num = (letter: string): number | undefined => words.get(letter)?.value;

    if (pl.malformed) {
      this.warn('MALFORMED_TEXT', `程序段中存在无法识别的字符 “${pl.malformed}”，已忽略这些字符并继续解析`, pl.line);
    }

    // ---- G 代码第一遍：更新模态状态并记录本段的非模态动作。 ----
    let hasG4 = false;
    let g52Flag = false;
    let refCommand: 'G28' | 'G30' | null = null;
    let machineCoordMove = false;
    let cycleAction: string | null = null;
    let explicitMotion: MotionCode | null = null;
    let suppressMotion = false;
    let unknownG = false;
    let toolCompFromH = false;
    let applyToolComp = false;

    for (const gw of gWords) {
      const value = gw.value;
      if (Number.isInteger(value)) {
        const code = Math.trunc(value);
        switch (code) {
          case 0:
          case 1:
          case 2:
          case 3: {
            this.motionMode = `G${code}` as MotionCode;
            explicitMotion = this.motionMode;
            this.cycle = undefined;
            cycleAction = null;
            break;
          }
          case 4:
            hasG4 = true;
            break;
          case 15:
            if (this.machine === 'okuma') {
              const h = num('H');
              if (h === undefined || !Number.isFinite(h) || h < 1 || h > 99) {
                this.error('OKUMA_G15_MISSING_H', 'Okuma G15 工件坐标系缺少有效的 H 号（H01–H99）', pl.line, '例如 G15 H01 选择工件坐标系 1（对应 G54）。');
              } else {
                this.activeOffsetIndex = Math.trunc(h);
              }
            } else {
              this.warn('G15_UNSUPPORTED', 'G15 极坐标指令仅按 Okuma 工件坐标含义支持；当前方言已忽略该程序段', pl.line);
              suppressMotion = true;
            }
            break;
          case 17:
          case 18:
          case 19:
            this.plane = `G${code}` as PlaneId;
            break;
          case 20:
            this.unit = 25.4;
            break;
          case 21:
            this.unit = 1;
            break;
          case 28:
          case 30:
            refCommand = code === 28 ? 'G28' : 'G30';
            this.cycle = undefined;
            cycleAction = null;
            explicitMotion = null;
            break;
          case 40:
            this.cutterComp = 'G40';
            break;
          case 41:
          case 42:
            this.cutterComp = code === 41 ? 'G41' : 'G42';
            this.warn('CUTTER_COMP_NOT_APPLIED', `${this.cutterComp} 刀具半径补偿仅记录状态，未对刀路做半径偏置`, pl.line, '本模拟器不计算 G41/G42 偏置轨迹；显示路径为编程中心轨迹。');
            break;
          case 43:
          case 44:
            applyToolComp = true;
            break;
          case 49:
            this.toolLengthComp = 0;
            break;
          case 50:
            if (this.machine === 'okuma') {
              this.warn('OKUMA_G50_IGNORED', 'Okuma 方言下 G50 不按坐标缩放处理，已忽略', pl.line);
            } else {
              this.scale = 1;
              suppressMotion = true;
            }
            break;
          case 51:
            if (this.machine === 'okuma') {
              this.warn('OKUMA_G51_IGNORED', 'Okuma 方言下 G51 不按坐标缩放处理，已忽略', pl.line);
            } else {
              const p = num('P');
              if (p === undefined) {
                this.warn('G51_MISSING_P', 'G51 缩放缺少 P 比例，已按比例 1 处理', pl.line, '请给出 P；本模拟器约定 P≤10 直接作比例，P>10 按 P/1000 解释（例如 P1500 = 1.5 倍）。');
                this.scale = 1;
              } else {
                const factor = p > 10 ? p / 1000 : p;
                if (!Number.isFinite(factor) || factor <= 0) {
                  this.error('G51_BAD_SCALE', `G51 缩放比例 P${p} 无效，必须为正数`, pl.line);
                } else {
                  this.scale = factor;
                  this.info('SCALE_APPLIED', `已应用 G51 坐标缩放 ×${factor}（未建模缩放中心，按程序原点缩放）`, pl.line);
                }
              }
              suppressMotion = true;
            }
            break;
          case 52:
            g52Flag = true;
            suppressMotion = true;
            break;
          case 53:
            machineCoordMove = true;
            this.cycle = undefined;
            cycleAction = null;
            explicitMotion = null;
            break;
          case 54:
          case 55:
          case 57:
          case 58:
          case 59:
            this.activeOffsetIndex = code - 53;
            break;
          case 56:
            if (this.machine === 'okuma') {
              toolCompFromH = true;
            } else {
              this.activeOffsetIndex = 3;
            }
            break;
          case 61:
          case 64:
            break;
          case 68:
            this.warn('ROTATION_UNSUPPORTED', 'G68 坐标旋转不受支持，已跳过该程序段', pl.line, '请在编辑器中展开旋转坐标，或仅作静态核对。');
            this.coordTransformActive = true;
            suppressMotion = true;
            break;
          case 69:
            this.coordTransformActive = false;
            break;
          case 90:
            this.distanceMode = 'G90';
            break;
          case 91:
            this.distanceMode = 'G91';
            break;
          case 98:
            this.returnMode = 'G98';
            break;
          case 99:
            this.returnMode = 'G99';
            break;
          case 10:
            this.warn('PROGRAMMABLE_DATA_UNSUPPORTED', 'G10 可编程数据输入不受支持，已跳过该程序段', pl.line);
            suppressMotion = true;
            break;
          case 94:
            if (this.feedMode === 'G95' && this.feedPerRev > 0 && this.spindleRpm > 0) {
              this.feedPerMin = this.feedPerRev * this.spindleRpm;
            }
            this.feedMode = 'G94';
            break;
          case 95:
            if (this.feedMode === 'G94' && this.feedPerMin > 0 && this.spindleRpm > 0) {
              this.feedPerRev = this.feedPerMin / this.spindleRpm;
            }
            this.feedMode = 'G95';
            this.warn('G95_FEED_MODE', 'G95 每转进给：仿真按当前主轴转速 S 换算为 mm/min', pl.line, '请确认同段或之前已有 S 与 M03/M04；否则缺少转速时按安全默认进给估算。');
            break;
          case 96:
          case 97:
            this.warn('LATHE_SPINDLE_MODE', `${gw.raw} 恒线速/恒转速主轴模式不影响铣削刀路，已忽略`, pl.line);
            break;
          default:
            if (CYCLE_GROUP.has(code)) {
              if (code === 80) {
                cycleAction = 'G80';
                this.cycle = undefined;
                explicitMotion = null;
              } else {
                cycleAction = `G${code}`;
                explicitMotion = null;
              }
            } else {
              unknownG = true;
              this.warn('UNKNOWN_G', `未支持的 G 代码 ${gw.raw}，已忽略`, pl.line, '本模拟器仅支持常见的铣削 ISO/EIA G 代码子集；请检查该代码是否影响坐标/运动。');
            }
            break;
        }
      } else if (Math.abs(value - 54.1) < 1e-9) {
        const p = num('P');
        if (p === undefined || !Number.isFinite(p) || p < 1 || Math.trunc(p) !== p) {
          this.error('G54_1_MISSING_P', 'G54.1 扩展工件坐标缺少有效的 P 号', pl.line, '例如 G54.1 P1；本模拟器将 P1 映射为扩展坐标索引 7（偏置默认 0）。');
        } else {
          this.activeOffsetIndex = 6 + Math.trunc(p);
          this.warn('G54_1_EXTENDED', `G54.1 P${Math.trunc(p)} 仅作为扩展工件坐标（默认偏置 0）处理，未映射到 G54–G59`, pl.line);
        }
      } else {
        unknownG = true;
        this.warn('UNKNOWN_G', `未支持的 G 代码 ${gw.raw}，已忽略该程序段`, pl.line);
        suppressMotion = true;
      }
    }

    // ---- 非 G 地址字：单位/进给/主轴/刀具与局部坐标。 ----
    if (g52Flag) {
      for (const axis of AXES) {
        const word = words.get(AXIS_LETTER[axis]);
        if (word) this.local[axis] = word.value * this.unit;
      }
    }

    const sWord = num('S');
    if (sWord !== undefined && Number.isFinite(sWord)) this.spindleRpm = Math.max(0, sWord);
    const fWord = num('F');
    if (fWord !== undefined) {
      if (fWord >= 0 && Number.isFinite(fWord)) {
        if (this.feedMode === 'G95') this.feedPerRev = fWord * this.unit;
        else this.feedPerMin = fWord * this.unit;
      } else {
        this.warn('NEGATIVE_FEED', `F${fWord} 无效，已忽略`, pl.line);
      }
    }
    const tWord = num('T');
    if (tWord !== undefined && Number.isFinite(tWord)) {
      this.tool = Math.max(0, Math.trunc(tWord));
      this.usedTools.add(this.tool);
    }
    if (applyToolComp || toolCompFromH) {
      const h = num('H');
      if (h !== undefined && Number.isFinite(h)) this.toolLengthComp = Math.trunc(h);
    }

    // M03/M04/M05 需要在同一段计算 G95 进给之前生效。
    for (const mw of mWords) {
      if (!Number.isInteger(mw.value)) continue;
      const code = Math.trunc(mw.value);
      if (code === 3 || code === 4) this.spindleOn = true;
      else if (code === 5) this.spindleOn = false;
    }

    // 不参与坐标运动的轴/字检查。
    for (const word of pl.words) {
      if (UNSUPPORTED_AXIS_LETTERS.has(word.letter)) {
        this.warn('AXIS_UNSUPPORTED', `未支持的轴/地址字 ${word.letter}（四/五轴或附加轴）已忽略：${word.raw}`, pl.line, '本模拟器只模拟 X/Y/Z 三轴直线、圆弧与钻孔循环。');
      } else if (!KNOWN_LETTERS.has(word.letter)) {
        this.warn('WORD_UNSUPPORTED', `未支持的地址字 ${word.raw}，已忽略`, pl.line);
      }
    }

    // ---- G4 暂停（X 秒或 P 毫秒）。 ----
    if (hasG4) {
      const x = num('X');
      const p = num('P');
      let seconds = 0;
      if (x !== undefined && Number.isFinite(x)) seconds = Math.max(0, x);
      else if (p !== undefined && Number.isFinite(p)) seconds = Math.max(0, p / 1000);
      else this.warn('G4_MISSING_DWELL', 'G4 暂停缺少 X（秒）或 P（毫秒）', pl.line);
      if (seconds > 0) this.dwellSec += seconds;
    }

    // ---- 运动/坐标动作选择。 ----
    const hasAxis = this.hasAxisWord(words);
    const hasArcGeom = this.hasArcGeometry(words);
    try {
      if (!hasG4) {
        if (refCommand) {
          this.doReferenceReturn(pl, words);
        } else if (machineCoordMove) {
          this.doMachineCoordinateMove(pl, words);
        } else if (
          this.coordTransformActive &&
          !suppressMotion &&
          (hasAxis || (explicitMotion !== null && (explicitMotion === 'G2' || explicitMotion === 'G3') && hasArcGeom))
        ) {
          this.warn(
            'TRANSFORM_MOTION_SKIPPED',
            `${this.plane} 平面运动处于 G68 坐标旋转下，旋转后的刀路尚未建模，已跳过本段`,
            pl.line,
            '请在编辑器中展开旋转坐标，或在模拟器中移除 G68/G69；G69 可恢复正常解析。',
          );
        } else if (cycleAction && cycleAction !== 'G80') {
          if (!suppressMotion) this.executeCycleBlock(pl, cycleAction, words);
        } else if (cycleAction === 'G80' && !explicitMotion) {
          // G80 仅取消固定循环；本段的 X/Y/Z 不解释为钻孔或进给。
        } else if (hasG4) {
          // 已处理。
        } else if (!suppressMotion) {
          if (explicitMotion === 'G2' || explicitMotion === 'G3') {
            if (hasAxis || hasArcGeom) this.executeRegularMotion(pl, words, explicitMotion);
            else this.error('ARC_NO_GEOMETRY', `${explicitMotion} 圆弧程序段缺少 R 或 I/J/K 参数`, pl.line, '圆弧至少需要 R，或 I/J/K 圆心增量。');
          } else if (explicitMotion === 'G0' || explicitMotion === 'G1') {
            if (hasAxis) this.executeRegularMotion(pl, words, explicitMotion);
          } else if (this.cycle && hasAxis && cycleAction !== 'G80') {
            this.executeCycleBlock(pl, this.cycle.code, words);
          } else if (this.cycle) {
            // 固定循环模态下没有轴地址：不产生新孔。
          } else if (hasAxis && !unknownG) {
            this.executeRegularMotion(pl, words, null);
          } else if (!unknownG && (this.motionMode === 'G2' || this.motionMode === 'G3') && hasArcGeom) {
            this.executeRegularMotion(pl, words, null);
          }
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.error('SIM_INTERNAL', `模拟该程序段时出现内部错误：${message}`, pl.line);
    }

    // ---- M 代码（子程序、返回、程序结束与其它）。 ----
    let jump: number | null = null;
    let endKind: 'M30' | 'M02' | null = null;
    for (const mw of mWords) {
      if (!Number.isInteger(mw.value)) {
        this.warn('UNKNOWN_M', `未支持的 M 代码 ${mw.raw}，已忽略`, pl.line);
        continue;
      }
      const code = Math.trunc(mw.value);
      switch (code) {
        case 0:
        case 1:
        case 3:
        case 4:
        case 5:
        case 6:
        case 7:
        case 8:
        case 9:
          break;
        case 2:
          endKind = 'M02';
          break;
        case 30:
          endKind = 'M30';
          break;
        case 98:
        case 198: {
          if (jump !== null || endKind) break;
          const p = num('P');
          const l = num('L');
          if (p === undefined || !Number.isFinite(p) || p < 1) {
            this.error('M98_MISSING_P', `${code === 98 ? 'M98' : 'M198'} 子程序调用缺少 P 程序号`, pl.line, '例如 M98 P2002 L2。');
            break;
          }
          const repeat = l !== undefined && Number.isFinite(l) ? Math.max(1, Math.trunc(l)) : 1;
          jump = this.callSubprogram(Math.trunc(p), repeat, pl.line, pc, code === 198);
          break;
        }
        case 99: {
          if (jump !== null || endKind) break;
          jump = this.doReturn('M99');
          break;
        }
        default:
          this.warn('UNKNOWN_M', `未支持的 M 代码 ${mw.raw}，已忽略`, pl.line);
          break;
      }
    }

    if (endKind) {
      this.programEnd = endKind;
      return STOP_PC;
    }
    if (jump !== null) return jump;
    return null;
  }

  run(): SimulationResult {
    if (!this.code.trim()) {
      this.info('EMPTY_PROGRAM', '程序为空，未生成刀路', 0, '请输入或导入 G 代码，或在“文件”中选择示例程序。');
    }
    if (this.machine === 'mazak' && /MAZATROL/i.test(this.code)) {
      this.warn('MAZATROL_UNSUPPORTED', '检测到 MAZATROL 字样：模拟器仅支持 Mazak EIA/ISO，不支持 MAZATROL 对话式程序', 0, '请在 Mazak 上转换为 EIA/ISO 后再导入，或仅使用本模拟器的机床识别结果。');
    }

    let pc = 0;
    while (pc >= 0 && pc < this.lines.length && !this.aborted) {
      if (this.steps >= MAX_STEPS) {
        this.error('STEP_LIMIT', `已执行超过 ${MAX_STEPS} 个程序段，可能存在死循环或过度递归，仿真已停止`, this.lines[pc]?.line ?? 0);
        this.aborted = true;
        break;
      }
      this.steps += 1;
      const pl = this.lines[pc];
      let next: number | null;
      try {
        next = this.executeLine(pl, pc);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.error('SIM_INTERNAL', `解析/模拟程序段时出现内部错误：${message}`, pl.line);
        next = null;
      }
      if (next === STOP_PC) break;
      pc = next === null ? pc + 1 : next;
    }
    void this.blockedPc;

    if (!this.programEnd) this.programEnd = 'EOF';
    if (this.moves.length === 0 && this.code.trim() && !this.diagnostics.some((d) => d.code === 'EMPTY_PROGRAM')) {
      this.info('NO_MOTION', '程序已解析，但没有生成任何刀路运动', 0, '请检查坐标、固定循环参数或是否有未支持的宏/指令。');
    }

    const stats = this.buildStats();
    const profile = getMachineProfile(this.machine);
    const dialectNote =
      this.source === 'selected'
        ? `${profile.name} · ${profile.family}（手动选择）`
        : `自动识别：${profile.name} · ${profile.family}（置信度 ${Math.round(this.detection.confidence * 100)}%）`;
    return {
      moves: this.moves,
      diagnostics: this.diagnostics,
      stats,
      machine: this.machine,
      machineSource: this.source,
      detection: this.detection,
      dialectNote,
    };
  }

  setSource(source: 'selected' | 'auto'): void {
    this.source = source;
  }

  private buildStats(): SimStats {
    let cutLength = 0;
    let rapidLength = 0;
    let duration = this.dwellSec;
    let cutMoveCount = 0;
    let rapidMoveCount = 0;
    let arcMoveCount = 0;
    let min = vec(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY);
    let max = vec(Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY);
    const tools = new Set<number>(this.usedTools);

    for (const move of this.moves) {
      duration += move.durationSec;
      if (move.kind === 'rapid') {
        rapidMoveCount += 1;
        rapidLength += move.lengthMm;
      } else {
        cutMoveCount += 1;
        cutLength += move.lengthMm;
      }
      if (move.kind === 'arc') arcMoveCount += 1;
      tools.add(move.tool);
      for (const point of move.points) {
        min = vec(Math.min(min.x, point.x), Math.min(min.y, point.y), Math.min(min.z, point.z));
        max = vec(Math.max(max.x, point.x), Math.max(max.y, point.y), Math.max(max.z, point.z));
      }
    }
    if (this.moves.length === 0) {
      min = vec(0, 0, 0);
      max = vec(0, 0, 0);
    }
    const sortedTools = [...tools].sort((a, b) => a - b);
    if (sortedTools.length === 0 && this.moves.length > 0) sortedTools.push(0);
    return {
      lineCount: this.rawLineCount(),
      moveCount: this.moves.length,
      cutMoveCount,
      rapidMoveCount,
      arcMoveCount,
      cycleHoleCount: this.cycleHoles,
      cutLengthMm: cutLength,
      rapidLengthMm: rapidLength,
      durationSec: duration,
      tools: sortedTools,
      min,
      max,
      programEnd: this.programEnd,
    };
  }
}

export function simulateProgram(code: string, options: SimulationOptions = {}): SimulationResult {
  const sourceCode = code ?? '';
  const detection = detectDialect(sourceCode);
  const explicit = options.machine && options.machine !== 'auto' ? options.machine : null;
  const machine: MachineId = explicit ?? detection.id;
  const simulator = new Simulator(sourceCode, options, machine, detection);
  simulator.setSource(explicit ? 'selected' : 'auto');
  return simulator.run();
}
