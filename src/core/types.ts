/** 核心领域类型：模拟器、可视化与界面都依赖这份契约。 */

export type MachineId = 'fanuc' | 'mazak' | 'okuma' | 'brother';
export type MachineSelection = MachineId | 'auto';
export type PlaneId = 'G17' | 'G18' | 'G19';
export type MotionKind = 'rapid' | 'linear' | 'arc' | 'plunge';
export type SimSeverity = 'error' | 'warning' | 'info';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * 一段可回放的刀路。所有坐标为工件坐标系（mm），z 轴向上为正。
 * points 为渲染采样点（首尾已包含 start/end）；直线至少有两个点。
 */
export interface ToolpathMove {
  id: number;
  kind: MotionKind;
  /** 源代码行号，从 1 开始。 */
  line: number;
  /** 产生该移动的原始程序段文本，最长约 120 字符。 */
  block: string;
  start: Vec3;
  end: Vec3;
  points: Vec3[];
  tool: number;
  spindle: number;
  /** 仿真进给，mm/min；快速移动为 0。 */
  feed: number;
  plane: PlaneId;
  /** 产生该移动的模态代码，如 G00 / G01 / G02 / G81。 */
  gcode: string;
  /** 是否属于材料去除运动（G1/G2/G3/固定循环切入）。 */
  isCut: boolean;
  isCycle: boolean;
  durationSec: number;
  lengthMm: number;
  cycle?: string;
}

export interface SimDiagnostic {
  id: string;
  severity: SimSeverity;
  code: string;
  message: string;
  /** 行号，从 1 开始；0 表示全局问题。 */
  line: number;
  hint?: string;
}

export interface SimStats {
  lineCount: number;
  moveCount: number;
  cutMoveCount: number;
  rapidMoveCount: number;
  arcMoveCount: number;
  cycleHoleCount: number;
  cutLengthMm: number;
  rapidLengthMm: number;
  durationSec: number;
  tools: number[];
  min: Vec3;
  max: Vec3;
  programEnd: 'M30' | 'M02' | 'M99' | 'RTS' | 'EOF' | null;
}

export type OffsetKey = 'G54' | 'G55' | 'G56' | 'G57' | 'G58' | 'G59';
export type WorkOffsetMap = Partial<Record<OffsetKey, Vec3>>;

export interface SimulationOptions {
  /** 默认 auto：按程序内容自动识别机床方言。 */
  machine?: MachineSelection;
  /** 工件坐标偏置，单位 mm，默认为 0。 */
  offsets?: WorkOffsetMap;
}

export interface DialectDetection {
  id: MachineId;
  confidence: number;
  evidence: string[];
  ranking: Array<{ id: MachineId; score: number }>;
}

export interface SimulationResult {
  moves: ToolpathMove[];
  diagnostics: SimDiagnostic[];
  stats: SimStats;
  machine: MachineId;
  machineSource: 'selected' | 'auto';
  detection: DialectDetection;
  dialectNote: string;
}

export interface MachineProfile {
  id: MachineId;
  name: string;
  shortName: string;
  family: string;
  accent: string;
  notes: string;
  supported: string[];
  unsupported: string[];
}

