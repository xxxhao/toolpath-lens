import { describe, expect, it } from 'vitest';
import {
  SAMPLES,
  getSample,
  simulateProgram,
  type SimulationOptions,
  type SimulationResult,
} from '../../src/core';

const errors = (result: SimulationResult) => result.diagnostics.filter((d) => d.severity === 'error');
const warnings = (result: SimulationResult) => result.diagnostics.filter((d) => d.severity === 'warning');
const sim = (code: string, options?: SimulationOptions) => simulateProgram(code, options);
const lastPoint = (result: SimulationResult) => result.moves[result.moves.length - 1]?.end;

describe('示例程序', () => {
  it.each(SAMPLES.map((sample) => [sample.id, sample] as const))('示例 %s 可无错误运行', (_id, sample) => {
    const result = sim(sample.code);
    expect(result.machine).toBe(sample.machine);
    expect(result.machineSource).toBe('auto');
    expect(result.stats.programEnd).not.toBeNull();
    expect(result.stats.programEnd).not.toBe('EOF');
    expect(result.moves.length).toBeGreaterThan(0);
    expect(errors(result)).toEqual([]);
    expect(result.stats.cutMoveCount).toBeGreaterThan(0);
    expect(result.stats.rapidMoveCount).toBeGreaterThan(0);
    expect(result.stats.lineCount).toBeGreaterThan(10);
    expect(result.stats.durationSec).toBeGreaterThan(0);
    expect(Number.isFinite(result.stats.durationSec)).toBe(true);
    for (const move of result.moves) {
      expect(move.points.length).toBeGreaterThanOrEqual(2);
      expect(move.points[0]).toEqual(move.start);
      expect(move.points[move.points.length - 1]).toEqual(move.end);
      expect(move.durationSec).toBeGreaterThanOrEqual(0);
      expect(move.block.length).toBeLessThanOrEqual(121);
      expect(Number.isFinite(move.lengthMm)).toBe(true);
    }
  });

  it.each(SAMPLES.filter((sample) => sample.id !== 'fanuc-dialog').map((sample) => [sample.id, sample] as const))(
    '示例 %s 包含圆弧插补并把圆弧写入统计',
    (_id, sample) => {
      const result = sim(sample.code);
      expect(result.stats.arcMoveCount).toBeGreaterThan(0);
      expect(result.moves.some((m) => m.kind === 'arc' && m.points.length > 2)).toBe(true);
      expect(result.moves.some((m) => m.kind === 'arc' && m.isCut)).toBe(true);
    },
  );

  it('Fanuc 子程序示例用 G91 + M98 L2 生成 Y 向偏移往复路径', () => {
    const sample = getSample('fanuc-dialog');
    expect(sample).toBeDefined();
    const result = sim(sample!.code);
    expect(errors(result)).toEqual([]);
    const cuts = result.moves.filter((m) => m.isCut);
    expect(cuts.length).toBeGreaterThanOrEqual(4);
    const last = lastPoint(result);
    expect(last?.x).toBeCloseTo(0, 6);
    expect(last?.y).toBeCloseTo(20, 6);
    expect(last?.z).toBeCloseTo(20, 6);
    const plunge = result.moves.find((m) => m.kind === 'plunge');
    expect(plunge?.end.z).toBeCloseTo(-1, 6);
    expect(cuts.some((m) => Math.abs(m.end.y - 20) < 1e-6)).toBe(true);
    expect(result.stats.programEnd).toBe('M30');
  });

  it('Mazak 示例的 G02 整圆被识别为无错误整圆刀路', () => {
    const result = sim(getSample('mazak-cover')!.code);
    expect(errors(result)).toEqual([]);
    const fullCircle = result.moves.find((m) => m.gcode === 'G02' && Math.abs(m.lengthMm - Math.PI * 18) < 0.05);
    expect(fullCircle).toBeDefined();
    expect(fullCircle!.start.x).toBeCloseTo(fullCircle!.end.x, 6);
    expect(fullCircle!.start.y).toBeCloseTo(fullCircle!.end.y, 6);
  });

  it('Okuma 示例顺序执行主程序与 CALL 子程序并正常 M02 结束', () => {
    const result = sim(getSample('okuma-mount')!.code);
    expect(result.machine).toBe('okuma');
    expect(errors(result)).toEqual([]);
    expect(result.stats.cycleHoleCount).toBe(4);
    expect(result.stats.programEnd).toBe('M02');
    expect(result.stats.tools).toEqual(expect.arrayContaining([1, 2]));
    expect(result.moves.every((m) => m.line > 0)).toBe(true);
    expect(lastPoint(result)?.z).toBeGreaterThan(40);
  });

  it('Brother 示例 G73 断屑啄钻为多次下刀并回初始面', () => {
    const result = sim(getSample('brother-sensor')!.code);
    expect(result.machine).toBe('brother');
    expect(errors(result)).toEqual([]);
    expect(result.stats.cycleHoleCount).toBe(2);
    const cyclePlunges = result.moves.filter((m) => m.isCycle && m.kind === 'plunge');
    expect(cyclePlunges.length).toBe(8);
    expect(cyclePlunges.filter((m) => m.end.z <= -10 + 1e-6).length).toBeGreaterThanOrEqual(2);
    expect(result.stats.programEnd).toBe('M30');
  });
});

describe('直线、单位、进给与基础模态', () => {
  it('支持 G0/G1、绝对/增量与工件坐标输出', () => {
    const result = sim(`G90 G21 G17
G0 X0. Y0. Z5.
G1 Z-1. F100
G91 G1 X10. Y0.
G90 G1 Y10.
M30`);
    expect(errors(result)).toEqual([]);
    expect(result.moves.map((m) => m.kind)).toEqual(['rapid', 'plunge', 'linear', 'linear']);
    expect(result.moves[0].end).toEqual({ x: 0, y: 0, z: 5 });
    expect(result.moves[1].start).toEqual({ x: 0, y: 0, z: 5 });
    expect(result.moves[1].end).toEqual({ x: 0, y: 0, z: -1 });
    expect(result.moves[2].end).toEqual({ x: 10, y: 0, z: -1 });
    expect(result.moves[3].end).toEqual({ x: 10, y: 10, z: -1 });
    expect(result.moves[2].feed).toBe(100);
    expect(result.moves[2].isCut).toBe(true);
    expect(result.moves[0].isCut).toBe(false);
    expect(result.stats.cutLengthMm).toBeCloseTo(26, 9);
    expect(result.stats.programEnd).toBe('M30');
  });

  it('G20 英寸输入转换为 mm，同时换算进给与时长', () => {
    const result = sim('G20 G90 G0 X1. Y0. Z0.\nG1 Z-0.1 F10.\nM30');
    expect(errors(result)).toEqual([]);
    expect(result.moves[0].kind).toBe('rapid');
    expect(result.moves[0].end.x).toBeCloseTo(25.4, 9);
    expect(result.moves[1].end.z).toBeCloseTo(-2.54, 9);
    expect(result.moves[1].feed).toBeCloseTo(254, 9);
    expect(result.moves[1].durationSec).toBeCloseTo(0.6, 9);
    expect(result.moves[0].durationSec).toBeCloseTo(25.4 / 200, 9);
  });

  it('小写、连写、行号、括号注释、分号注释与 CRLF 均可解析', () => {
    const result = sim('g90g21g17g0x0y0z5\r\n(comment here) n10 g1z-1f100 ; tail comment\r\ng91g1x10y0\r\n%\r\nM30\r\n');
    expect(errors(result)).toEqual([]);
    expect(result.moves).toHaveLength(3);
    expect(result.moves[2].end).toEqual({ x: 10, y: 0, z: -1 });
    expect(result.stats.programEnd).toBe('M30');
  });

  it('缺少 F 的切削运动给出 warning，并使用有限的安全进给', () => {
    const result = sim('G0 X0 Y0 Z0\nG1 X10.\nM30');
    expect(errors(result)).toEqual([]);
    const move = result.moves[0];
    expect(move.kind).toBe('linear');
    expect(move.feed).toBe(600);
    expect(move.durationSec).toBeCloseTo(1, 9);
    expect(warnings(result).some((d) => d.code === 'FEED_NOT_SET')).toBe(true);
  });

  it('G95 每转进给按 S 换算，不产生无穷大时长', () => {
    const result = sim('G90 G21 G17 G0 X0 Y0 Z5\nS1000 M03 G95\nG1 Z0. F0.2\nM30');
    expect(errors(result)).toEqual([]);
    const plunge = result.moves.find((m) => m.kind === 'plunge');
    expect(plunge).toBeDefined();
    expect(plunge!.feed).toBeCloseTo(200, 9);
    expect(plunge!.durationSec).toBeCloseTo(1.5, 9);
    expect(Number.isFinite(plunge!.durationSec)).toBe(true);
    expect(warnings(result).some((d) => d.code === 'G95_FEED_MODE')).toBe(true);
  });

  it('G95 缺少主轴转速时给出 warning 并按安全进给估算', () => {
    const result = sim('G90 G21 G17 G0 X0 Y0 Z5\nG95 G1 Z0. F0.2\nM30');
    const plunge = result.moves.find((m) => m.kind === 'plunge');
    expect(plunge).toBeDefined();
    expect(plunge!.feed).toBe(600);
    expect(Number.isFinite(plunge!.durationSec)).toBe(true);
    expect(warnings(result).some((d) => d.code === 'G95_NO_SPINDLE')).toBe(true);
    expect(errors(result)).toEqual([]);
  });

  it('G4 的 X（秒）与 P（毫秒）均计入总时长且不产生移动', () => {
    const result = sim('G0 X0 Y0 Z0\nG4 P500\nG4 X1.0\nG1 X10. F100\nM30');
    expect(errors(result)).toEqual([]);
    expect(result.moves).toHaveLength(1);
    const moveTime = result.moves.reduce((sum, m) => sum + m.durationSec, 0);
    expect(result.stats.durationSec - moveTime).toBeCloseTo(1.5, 9);
    expect(result.moves[0].durationSec).toBeCloseTo(6, 9);
  });

  it('跟踪刀具号并忽略半径补偿对几何的影响', () => {
    const result = sim('G90 G21 G17\nT01 M06\nG0 X0 Y0 Z0\nT02\nG41 G1 X10. Y0. F100\nG40\nM30');
    expect(errors(result)).toEqual([]);
    expect(warnings(result).some((d) => d.code === 'CUTTER_COMP_NOT_APPLIED')).toBe(true);
    expect(result.moves[0].tool).toBe(2);
    expect(result.moves[0].lengthMm).toBeCloseTo(10, 9);
    expect(result.stats.tools).toEqual([1, 2]);
  });
});

describe('G02/G03 圆弧', () => {
  it('G17 G03 四分之一圆：半径、采样点、弧长与进给正确', () => {
    const result = sim('G90 G21 G17 G0 X10. Y0. Z0.\nG3 X0. Y10. I-10. J0. F300\nM30');
    expect(errors(result)).toEqual([]);
    const arc = result.moves[1];
    expect(arc.kind).toBe('arc');
    expect(arc.gcode).toBe('G03');
    expect(arc.plane).toBe('G17');
    expect(arc.start).toEqual({ x: 10, y: 0, z: 0 });
    expect(arc.end).toEqual({ x: 0, y: 10, z: 0 });
    expect(arc.points.length).toBeGreaterThan(5);
    expect(arc.points[0]).toEqual(arc.start);
    expect(arc.points[arc.points.length - 1]).toEqual(arc.end);
    expect(arc.points.some((p) => Math.abs(p.x - Math.SQRT1_2 * 10) < 1e-6 && Math.abs(p.y - Math.SQRT1_2 * 10) < 1e-6)).toBe(true);
    expect(arc.lengthMm).toBeCloseTo(Math.PI * 5, 9);
    expect(arc.durationSec).toBeCloseTo(Math.PI * 5 / 5, 9);
    expect(arc.isCut).toBe(true);
    expect(result.stats.arcMoveCount).toBe(1);
    expect(result.stats.max.x).toBeCloseTo(10, 6);
    expect(result.stats.max.y).toBeCloseTo(10, 6);
  });

  it('G18 G02 在 ZX 平面按 K→Z、I→X 映射圆心', () => {
    const result = sim('G90 G21 G18 G0 X10. Y0. Z0.\nG2 X0. Y0. Z10. I-10. K0. F300\nM30');
    expect(errors(result)).toEqual([]);
    const arc = result.moves[1];
    expect(arc.kind).toBe('arc');
    expect(arc.plane).toBe('G18');
    expect(arc.end).toEqual({ x: 0, y: 0, z: 10 });
    expect(arc.points.some((p) => Math.abs(p.x - Math.SQRT1_2 * 10) < 1e-5 && Math.abs(p.z - Math.SQRT1_2 * 10) < 1e-5 && Math.abs(p.y) < 1e-9)).toBe(true);
    expect(arc.lengthMm).toBeCloseTo(Math.PI * 5, 9);
    for (const point of arc.points) expect(point.y).toBeCloseTo(0, 9);
  });

  it('G19 G03 在 YZ 平面按 J→Y、K→Z 映射圆心', () => {
    const result = sim('G90 G21 G19 G0 X5. Y10. Z0.\nG3 X5. Y0. Z10. J-10. K0. F300\nM30');
    expect(errors(result)).toEqual([]);
    const arc = result.moves[1];
    expect(arc.kind).toBe('arc');
    expect(arc.plane).toBe('G19');
    expect(arc.end).toEqual({ x: 5, y: 0, z: 10 });
    expect(arc.points.some((p) => Math.abs(p.y - Math.SQRT1_2 * 10) < 1e-5 && Math.abs(p.z - Math.SQRT1_2 * 10) < 1e-5 && Math.abs(p.x - 5) < 1e-9)).toBe(true);
    for (const point of arc.points) expect(point.x).toBeCloseTo(5, 9);
  });

  it('G17 I/J 整圆：起点=终点时画完整 360°', () => {
    const result = sim('G90 G21 G17 G0 X10. Y0. Z0.\nG2 X10. Y0. I-10. J0. F300\nM30');
    expect(errors(result)).toEqual([]);
    const arc = result.moves[1];
    expect(arc.kind).toBe('arc');
    expect(arc.start).toEqual({ x: 10, y: 0, z: 0 });
    expect(arc.end).toEqual({ x: 10, y: 0, z: 0 });
    expect(arc.points.length).toBeGreaterThan(20);
    expect(arc.lengthMm).toBeCloseTo(2 * Math.PI * 10, 8);
    expect(result.stats.min.x).toBeCloseTo(-10, 6);
    expect(result.stats.max.x).toBeCloseTo(10, 6);
    expect(result.stats.min.y).toBeCloseTo(-10, 6);
    expect(result.stats.max.y).toBeCloseTo(10, 6);
    const half = arc.points[Math.round((arc.points.length - 1) / 2)];
    expect(half.x).toBeCloseTo(-10, 5);
    expect(half.y).toBeCloseTo(0, 5);
  });

  it('只有 I/J/K、无 X/Y 地址的模态整圆也可以执行', () => {
    const result = sim('G90 G21 G17 G0 X10. Y0. Z0.\nG3 I-10. J0. F300\nM30');
    expect(errors(result)).toEqual([]);
    const arc = result.moves[1];
    expect(arc).toBeDefined();
    expect(arc.lengthMm).toBeCloseTo(2 * Math.PI * 10, 8);
  });

  it('R 正值取短弧，R 负值取长弧；两者终点一致、弧长不同', () => {
    const shortArc = sim('G90 G21 G17 G0 X0. Y0. Z0.\nG2 X10. Y0. R10. F300\nM30');
    const longArc = sim('G90 G21 G17 G0 X0. Y0. Z0.\nG2 X10. Y0. R-10. F300\nM30');
    expect(errors(shortArc)).toEqual([]);
    expect(errors(longArc)).toEqual([]);
    const s = shortArc.moves.find((m) => m.kind === 'arc')!;
    const l = longArc.moves.find((m) => m.kind === 'arc')!;
    expect(s).toBeDefined();
    expect(l).toBeDefined();
    expect(s.end).toEqual({ x: 10, y: 0, z: 0 });
    expect(l.end).toEqual({ x: 10, y: 0, z: 0 });
    expect(s.lengthMm).toBeCloseTo((Math.PI * 10) / 3, 8);
    expect(l.lengthMm).toBeCloseTo((Math.PI * 10 * 5) / 3, 8);
    expect(l.lengthMm).toBeGreaterThan(s.lengthMm);
    // R>0 中心 (5, -√75)，短弧顶点 y≈1.3397；R<0 长弧越过上方，最高约 18.66。
    expect(shortArc.stats.max.y).toBeCloseTo(1.339746, 4);
    expect(longArc.stats.max.y).toBeCloseTo(18.660254, 4);
    expect(shortArc.stats.min.y).toBeGreaterThan(-1);
  });

  it('螺旋插补法向轴随角度线性变化并计入三维弧长', () => {
    const result = sim('G90 G21 G17 G0 X10. Y0. Z0.\nG3 X0. Y10. Z5. I-10. J0. F300\nM30');
    expect(errors(result)).toEqual([]);
    const arc = result.moves[1];
    const mid = arc.points[Math.round((arc.points.length - 1) / 2)];
    expect(mid.z).toBeCloseTo(2.5, 4);
    expect(mid.x).toBeCloseTo(Math.SQRT1_2 * 10, 4);
    expect(mid.y).toBeCloseTo(Math.SQRT1_2 * 10, 4);
    expect(arc.lengthMm).toBeCloseTo(Math.sqrt((Math.PI * 5) ** 2 + 25), 8);
    expect(arc.end.z).toBe(5);
    for (let i = 1; i < arc.points.length; i += 1) {
      expect(arc.points[i].z).toBeGreaterThanOrEqual(arc.points[i - 1].z - 1e-9);
    }
  });

  it('G91 增量圆弧使用相对圆心的 I/J 偏移与增量终点', () => {
    const result = sim('G90 G21 G17 G0 X20. Y10. Z0.\nG91 G3 X-10. Y10. I-10. J0. F300\nM30');
    expect(errors(result)).toEqual([]);
    const arc = result.moves[1];
    expect(arc.start).toEqual({ x: 20, y: 10, z: 0 });
    expect(arc.end).toEqual({ x: 10, y: 20, z: 0 });
    expect(arc.lengthMm).toBeCloseTo(Math.PI * 5, 8);
    const quarterPoint = arc.points.find((p) => Math.abs(p.x - 17.071068) < 1e-4);
    expect(quarterPoint?.y).toBeCloseTo(17.071068, 4);
  });

  it('无效圆弧半径给出带行号的 error 并跳过运动，不崩溃', () => {
    const result = sim('G90 G21 G17 G0 X0. Y0. Z0.\nG2 X30. Y0. R10. F300\nG0 X1.\nM30');
    const list = errors(result);
    expect(list.length).toBeGreaterThan(0);
    expect(list.some((d) => d.code === 'ARC_BAD_RADIUS' && d.line === 2)).toBe(true);
    expect(list.every((d) => d.line === 2)).toBe(true);
    expect(result.moves.every((m) => m.kind !== 'arc')).toBe(true);
    expect(result.moves.some((m) => m.kind === 'rapid' && m.end.x === 1)).toBe(true);
  });

  it('圆弧终点半径不一致 / R 与 IJK 冲突 / 缺少参数 / R 整圆均报 error', () => {
    const mismatch = sim('G0 X10. Y0.\nG2 X0. Y12. I-10. J0. F300\nM30');
    expect(errors(mismatch).some((d) => d.code === 'ARC_RADIUS_MISMATCH')).toBe(true);
    expect(mismatch.moves.every((m) => m.kind !== 'arc')).toBe(true);

    const both = sim('G0 X10. Y0.\nG2 X0. Y10. I-10. J0. R10. F300\nM30');
    expect(errors(both).some((d) => d.code === 'ARC_R_AND_IJK')).toBe(true);

    const none = sim('G0 X10. Y0.\nG2 X0. Y10. F300\nM30');
    expect(errors(none).some((d) => d.code === 'ARC_NO_GEOMETRY')).toBe(true);

    const rFull = sim('G0 X10. Y0.\nG2 X10. Y0. R10. F300\nM30');
    expect(errors(rFull).some((d) => d.code === 'ARC_FULL_CIRCLE_R')).toBe(true);
  });

  it('I/J 圆心为零导致半径为零时报 error', () => {
    const result = sim('G0 X10. Y0.\nG2 X0. Y10. I0. J0. F300\nM30');
    expect(errors(result).some((d) => d.code === 'ARC_ZERO_RADIUS')).toBe(true);
    expect(result.moves.every((m) => m.kind !== 'arc')).toBe(true);
  });

  it('显式 G2/G3 无轴地址且无圆弧参数时报 error', () => {
    const result = sim('G0 X0 Y0\nG2 F300\nM30');
    expect(errors(result).some((d) => d.code === 'ARC_NO_GEOMETRY')).toBe(true);
  });
});

describe('固定循环 G73–G89', () => {
  it('G99 G81：两孔路径、孔底深度、回到 R 平面与孔数统计', () => {
    const result = sim('G90 G21 G17 G0 X0 Y0 Z10.\nG99 G81 X10. Y20. Z-5. R2. F100\nX30.\nG80\nG0 Z20.\nM30');
    expect(errors(result)).toEqual([]);
    expect(result.stats.cycleHoleCount).toBe(2);
    expect(result.stats.programEnd).toBe('M30');
    const cycleMoves = result.moves.filter((m) => m.isCycle);
    expect(cycleMoves).toHaveLength(7);
    expect(cycleMoves.every((m) => m.gcode === 'G81')).toBe(true);
    const plunges = cycleMoves.filter((m) => m.kind === 'plunge');
    expect(plunges).toHaveLength(2);
    expect(plunges[0].end).toEqual({ x: 10, y: 20, z: -5 });
    expect(plunges[1].end).toEqual({ x: 30, y: 20, z: -5 });
    expect(plunges.every((m) => m.isCut && m.isCycle && m.cycle === 'G81' && m.feed === 100)).toBe(true);
    expect(cycleMoves[0].kind).toBe('rapid');
    expect(cycleMoves[0].end).toEqual({ x: 10, y: 20, z: 10 });
    expect(cycleMoves[3].end).toEqual({ x: 10, y: 20, z: 2 });
    expect(cycleMoves[6].end).toEqual({ x: 30, y: 20, z: 2 });
    expect(result.moves[result.moves.length - 1].end).toEqual({ x: 30, y: 20, z: 20 });
    expect(result.moves[result.moves.length - 1].isCycle).toBe(false);
  });

  it('G98 每个孔返回初始平面，G99 返回 R 平面', () => {
    const g98 = sim('G90 G21 G17 G0 X0 Y0 Z10.\nG98 G81 X10. Y20. Z-5. R2. F100\nX30.\nG80\nM30');
    expect(errors(g98)).toEqual([]);
    const m98 = g98.moves.filter((m) => m.isCycle);
    expect(m98).toHaveLength(8);
    expect(m98.filter((m) => m.kind === 'rapid' && m.start.z === -5 && m.end.z === 10)).toHaveLength(2);
    expect(m98[m98.length - 1].end.z).toBe(10);

    const g99 = sim('G90 G21 G17 G0 X0 Y0 Z10.\nG99 G81 X10. Y20. Z-5. R2. F100\nX30.\nG80\nM30');
    const m99 = g99.moves.filter((m) => m.isCycle);
    expect(m99[m99.length - 1].end.z).toBe(2);
    expect(m99.filter((m) => m.kind === 'rapid' && m.start.z === -5 && m.end.z === 10)).toHaveLength(0);
  });

  it('G83 啄钻按 Q 分层、每层退到 R，再继续下一层', () => {
    const result = sim('G90 G21 G17 G0 X0 Y0 Z10.\nG99 G83 X0 Y0 Z-10. R2. Q3. F100\nG80\nM30');
    expect(errors(result)).toEqual([]);
    const cycleMoves = result.moves.filter((m) => m.isCycle);
    const pecks = cycleMoves.filter((m) => m.kind === 'plunge');
    expect(pecks).toHaveLength(4);
    expect(pecks.map((m) => m.end.z)).toEqual([-1, -4, -7, -10]);
    expect(pecks.every((m) => m.feed === 100 && m.gcode === 'G83' && m.cycle === 'G83')).toBe(true);
    // 前三次每层后回 R=2；最后一次按 G99 也回 R=2。
    const retractsToR = cycleMoves.filter((m) => m.kind === 'rapid' && m.end.z === 2);
    expect(retractsToR.length).toBeGreaterThanOrEqual(4);
    expect(cycleMoves[cycleMoves.length - 1].end).toEqual({ x: 0, y: 0, z: 2 });
    expect(result.stats.cycleHoleCount).toBe(1);
  });

  it('G83 G91 的 R 按初始平面增量、Z 按 R 平面增量、X 按上一孔增量', () => {
    const result = sim('G90 G21 G17 G0 X0 Y0 Z10.\nG91 G99 G81 X10. Y0 Z-5. R-8. F100\nX10.\nG80\nM30');
    expect(errors(result)).toEqual([]);
    expect(result.stats.cycleHoleCount).toBe(2);
    const plunges = result.moves.filter((m) => m.isCycle && m.kind === 'plunge');
    expect(plunges).toHaveLength(2);
    expect(plunges[0].start.z).toBe(2);
    expect(plunges[0].end).toEqual({ x: 10, y: 0, z: -3 });
    expect(plunges[1].end).toEqual({ x: 20, y: 0, z: -3 });
    const cycleMoves = result.moves.filter((m) => m.isCycle);
    expect(cycleMoves[cycleMoves.length - 1].end.z).toBe(2);
  });

  it('G91 固定循环 L 次数按 X/Y 增量生成重复孔', () => {
    const result = sim('G90 G21 G17 G0 X0 Y0 Z10.\nG91 G99 G81 X10. Y0 Z-5. R-8. L2 F100\nG80\nM30');
    expect(errors(result)).toEqual([]);
    expect(result.stats.cycleHoleCount).toBe(2);
    const plunges = result.moves.filter((m) => m.isCycle && m.kind === 'plunge');
    expect(plunges.map((m) => m.end.x)).toEqual([10, 20]);
    expect(plunges.map((m) => m.end.z)).toEqual([-3, -3]);
    expect(warnings(result)).toEqual([]);
  });

  it('G90 下 L 重复给出 warning 并只加工一个孔', () => {
    const result = sim('G90 G21 G17 G0 X0 Y0 Z10.\nG81 X10. Y0 Z-5. R2. L3 F100\nG80\nM30');
    expect(errors(result)).toEqual([]);
    expect(warnings(result).some((d) => d.code === 'CYCLE_L_ABSOLUTE')).toBe(true);
    expect(result.stats.cycleHoleCount).toBe(1);
  });

  it('G84 攻丝展开为向下进给 + 向上进给，并按 G98 回初始平面', () => {
    const result = sim('G90 G21 G17 G0 X0 Y0 Z10.\nG98 G84 X5. Y5. Z-8. R2. F200\nG80\nM30');
    expect(errors(result)).toEqual([]);
    const cycleMoves = result.moves.filter((m) => m.isCycle);
    expect(cycleMoves).toHaveLength(5);
    expect(cycleMoves[2].kind).toBe('plunge');
    expect(cycleMoves[2].start.z).toBe(2);
    expect(cycleMoves[2].end.z).toBe(-8);
    expect(cycleMoves[2].isCut).toBe(true);
    expect(cycleMoves[3].kind).toBe('linear');
    expect(cycleMoves[3].start.z).toBe(-8);
    expect(cycleMoves[3].end.z).toBe(2);
    expect(cycleMoves[3].isCut).toBe(true);
    expect(cycleMoves[3].feed).toBe(200);
    expect(cycleMoves[4].kind).toBe('rapid');
    expect(cycleMoves[4].end.z).toBe(10);
    expect(result.stats.cycleHoleCount).toBe(1);
  });

  it('G82 的 P 暂停计入总时长；G73 分层并保持 G98 返回初始面', () => {
    const g82 = sim('G90 G21 G17 G0 X0 Y0 Z10.\nG99 G82 X5. Y5. Z-6. R2. P500 F100\nG80\nM30');
    expect(errors(g82)).toEqual([]);
    const moveTime = g82.moves.reduce((sum, m) => sum + m.durationSec, 0);
    expect(g82.stats.durationSec - moveTime).toBeCloseTo(0.5, 9);

    const g73 = sim('G90 G21 G17 G0 X0 Y0 Z10.\nG98 G73 X5. Y5. Z-10. R2. Q4. F100\nG80\nM30');
    expect(errors(g73)).toEqual([]);
    const pecks = g73.moves.filter((m) => m.isCycle && m.kind === 'plunge');
    expect(pecks.map((m) => m.end.z)).toEqual([-2, -6, -10]);
    expect(g73.moves[g73.moves.length - 1].end.z).toBe(10);
  });

  it('G80 取消循环，轴地址不会继续钻孔；后续 G0 自动取消循环', () => {
    const g80 = sim('G0 X0 Y0 Z10.\nG81 X10. Y0 Z-5. R2. F100\nG80 X50. Y0\nG0 X0 Y0 Z10.\nM30');
    expect(errors(g80)).toEqual([]);
    expect(g80.stats.cycleHoleCount).toBe(1);
    expect(g80.moves.some((m) => Math.abs(m.end.x - 50) < 1e-6)).toBe(false);
    expect(g80.moves.filter((m) => m.isCycle)).toHaveLength(4);

    const autoCancel = sim('G0 X0 Y0 Z10.\nG81 X10. Y0 Z-5. R2. F100\nG0 X20. Y0 Z10.\nX30.\nM30');
    expect(errors(autoCancel)).toEqual([]);
    expect(autoCancel.stats.cycleHoleCount).toBe(1);
    expect(autoCancel.moves.filter((m) => m.isCycle)).toHaveLength(4);
    expect(autoCancel.moves[autoCancel.moves.length - 1].end.x).toBe(30);
  });

  it('固定循环缺少 R / Z / Q 时报 error 且不生成错误孔', () => {
    const noR = sim('G0 X0 Y0 Z10.\nG81 X10. Y0 Z-5. F100\nM30');
    expect(errors(noR).some((d) => d.code === 'CYCLE_MISSING_R')).toBe(true);
    expect(noR.stats.cycleHoleCount).toBe(0);

    const noZ = sim('G0 X0 Y0 Z10.\nG81 X10. Y0 R2. F100\nM30');
    expect(errors(noZ).some((d) => d.code === 'CYCLE_MISSING_Z')).toBe(true);

    const noQ = sim('G0 X0 Y0 Z10.\nG83 X10. Y0 Z-10. R2. F100\nM30');
    expect(errors(noQ).some((d) => d.code === 'CYCLE_MISSING_Q')).toBe(true);
    expect(noQ.stats.cycleHoleCount).toBe(0);
  });

  it('G18/G19 下的固定循环给出 warning 并跳过，而不是画错轴', () => {
    const result = sim('G0 X0 Y0 Z10.\nG18 G81 X0 Y0 Z-5. R2. F100\nM30');
    expect(errors(result)).toEqual([]);
    expect(warnings(result).some((d) => d.code === 'CYCLE_PLANE')).toBe(true);
    expect(result.stats.cycleHoleCount).toBe(0);
  });

  it('G85/G86/G89/G87 等循环能展开为运动且不崩溃', () => {
    for (const code of ['G85', 'G86', 'G88', 'G89', 'G74', 'G76', 'G87']) {
      const result = sim(`G90 G21 G17 G0 X0 Y0 Z10.\nG99 ${code} X5. Y5. Z-6. R2. P100 F100\nG80\nM30`);
      expect(errors(result), `${code} should not error`).toEqual([]);
      expect(result.stats.cycleHoleCount, `${code} hole count`).toBe(1);
      expect(result.moves.some((m) => m.isCycle && m.isCut && (m.kind === 'plunge' || m.kind === 'linear'))).toBe(true);
      expect(result.moves.every((m) => Number.isFinite(m.durationSec))).toBe(true);
    }
  });
});

describe('子程序 M98/M198/M99 与 Okuma CALL/RTS', () => {
  it('M98 P L2 以 G91 语义调用两次，状态保持并继续后续程序', () => {
    const result = sim(`%
O1000 (MAIN)
G90 G21 G17 G0 X0 Y0 Z5.
G1 Z-1. F100
G91
M98 P2000 L2
G90
G0 Z20.
M30
%
O2000 (SUB)
G1 X5. F200
G1 Y2.
M99
%`);
    expect(errors(result)).toEqual([]);
    expect(result.moves).toHaveLength(7);
    expect(result.moves.filter((m) => m.isCut)).toHaveLength(5);
    expect(result.moves.filter((m) => m.isCut).map((m) => m.end)).toEqual([
      { x: 0, y: 0, z: -1 },
      { x: 5, y: 0, z: -1 },
      { x: 5, y: 2, z: -1 },
      { x: 10, y: 2, z: -1 },
      { x: 10, y: 4, z: -1 },
    ]);
    expect(lastPoint(result)).toEqual({ x: 10, y: 4, z: 20 });
    expect(result.stats.programEnd).toBe('M30');
  });

  it('找不到子程序时给出 error，后续程序继续执行', () => {
    const result = sim('O1000\nG0 X0 Y0 Z5.\nM98 P9999\nG1 X10. F100\nM30');
    expect(errors(result).some((d) => d.code === 'SUBPROGRAM_NOT_FOUND' && d.line === 3)).toBe(true);
    expect(result.moves.some((m) => m.kind === 'linear' && m.end.x === 10)).toBe(true);
    expect(result.stats.programEnd).toBe('M30');
  });

  it('M198 子程序不在当前文本中时只给 warning；本地存在时正常调用', () => {
    const external = sim('O1000\nG0 X0 Y0 Z5.\nM198 P9999\nM30');
    expect(errors(external)).toEqual([]);
    expect(warnings(external).some((d) => d.code === 'M198_EXTERNAL')).toBe(true);
    expect(external.moves).toHaveLength(1);

    const local = sim('O1000\nG0 X0 Y0 Z0.\nM198 P2000\nM30\nO2000\nG91 G1 X5. F100\nM99');
    expect(errors(local)).toEqual([]);
    expect(local.moves[local.moves.length - 1].end.x).toBe(5);
    expect(local.stats.programEnd).toBe('M30');
  });

  it('递归子程序超过深度限制时中止调用，不会死循环', () => {
    const result = sim('O100\nG0 X0 Y0 Z0.\nM98 P100\nM30');
    expect(errors(result).some((d) => d.code === 'SUBPROGRAM_RECURSION')).toBe(true);
    expect(result.stats.programEnd).toBe('M30');
    expect(result.moves.length).toBe(0);
  });

  it('主程序 M99 结束并在统计中记录 M99', () => {
    const result = sim('O100\nG0 X0 Y0 Z5.\nM99');
    expect(errors(result)).toEqual([]);
    expect(result.stats.programEnd).toBe('M99');
    expect(result.moves).toHaveLength(1);
  });

  it('Okuma G15 H02 选择 G55 偏置、G56 H 只作刀长补偿，CALL/RTS 调用文本内子程序', () => {
    const code = `$O100.MIN%
G90 G21 G17 G94
G15 H02
G56 H03
G0 X0 Y0 Z5.
CALL O200
G90 G0 Z20.
M02
%
$O200.MIN%
G15 H02
G56 H07
G91 G1 X10. F100
RTS
%`;
    const result = sim(code, { offsets: { G55: { x: 100, y: 0, z: 0 } } });
    expect(result.machine).toBe('okuma');
    expect(errors(result)).toEqual([]);
    expect(warnings(result)).toEqual([]);
    expect(result.stats.programEnd).toBe('M02');
    expect(result.stats.tools).toEqual([0]);
    const moves = result.moves;
    expect(moves).toHaveLength(3);
    // G15 H02 后当前点从 0 跳变为 -100；G0 X0 把 X 拉回 0。
    expect(moves[0].start.x).toBeCloseTo(-100, 9);
    expect(moves[0].end).toEqual({ x: 0, y: 0, z: 5 });
    expect(moves[1].start).toEqual({ x: 0, y: 0, z: 5 });
    expect(moves[1].end).toEqual({ x: 10, y: 0, z: 5 });
    expect(moves[1].kind).toBe('linear');
    expect(moves[1].feed).toBe(100);
    expect(moves[2].start).toEqual({ x: 10, y: 0, z: 5 });
    expect(moves[2].end).toEqual({ x: 10, y: 0, z: 20 });
    expect(lastPoint(result)).toEqual({ x: 10, y: 0, z: 20 });
  });

  it('Okuma G15 缺少 H 报 error；G50/G51 被提示并忽略，不误当缩放', () => {
    const result = sim('$O10.MIN%\nG90 G21 G17 G94\nG0 X0 Y0 Z5.\nG51 P2.\nG1 X10. F100\nG50\nG15\nM02');
    expect(errors(result).some((d) => d.code === 'OKUMA_G15_MISSING_H')).toBe(true);
    expect(warnings(result).filter((d) => d.code === 'OKUMA_G50_IGNORED')).toHaveLength(1);
    expect(warnings(result).filter((d) => d.code === 'OKUMA_G51_IGNORED')).toHaveLength(1);
    const cut = result.moves.find((m) => m.kind === 'linear');
    expect(cut?.lengthMm).toBeCloseTo(10, 9);
  });

  it('Okuma CALL 缺少子程序号报 error，其他方言的 RTS/CALL 给出 warning 并忽略', () => {
    const missing = sim('$O10.MIN%\nCALL\nM02');
    expect(errors(missing).some((d) => d.code === 'CALL_MISSING_PROGRAM')).toBe(true);

    const fanuc = sim('O100\nCALL O200\nG0 X10.\nRTS\nM30', { machine: 'fanuc' });
    expect(errors(fanuc)).toEqual([]);
    expect(warnings(fanuc).some((d) => d.code === 'CALL_UNSUPPORTED')).toBe(true);
    expect(warnings(fanuc).some((d) => d.code === 'RTS_UNSUPPORTED')).toBe(true);
    expect(fanuc.moves[0].end.x).toBe(10);
  });
});

describe('坐标系、偏置、缩放、参考点与 G53', () => {
  it('切换 G55 后同一机床位置在新工件坐标中产生路径跳变；G54/G55 偏置被采用', () => {
    const result = sim('G90 G21 G17 G54\nG0 X0 Y0 Z0\nG1 X10. F100\nG55\nG1 X0. F100\nM30', {
      offsets: { G55: { x: 20, y: 0, z: 0 } },
    });
    expect(errors(result)).toEqual([]);
    expect(result.moves).toHaveLength(2);
    expect(result.moves[0].start.x).toBe(0);
    expect(result.moves[0].end.x).toBe(10);
    // 切换 G55 时刀具未移动，但新工件坐标下起点是 -10 → 与上一段终点 10 之间有 20mm 不连续。
    expect(result.moves[1].start.x).toBeCloseTo(-10, 9);
    expect(result.moves[1].end.x).toBeCloseTo(0, 9);
    expect(result.stats.cutLengthMm).toBeCloseTo(20, 9);
  });

  it('G53 使用机械坐标并忽略当前工件偏置', () => {
    const result = sim('G90 G21 G17 G54\nG0 X0 Y0 Z0\nG1 X10. F100\nG53 G0 X0\nG0 X0\nM30', {
      offsets: { G54: { x: 10, y: 0, z: 0 } },
    });
    expect(errors(result)).toEqual([]);
    expect(result.moves).toHaveLength(3);
    expect(result.moves[0].kind).toBe('linear');
    expect(result.moves[0].start.x).toBeCloseTo(0, 9);
    expect(result.moves[0].end.x).toBeCloseTo(10, 9);
    expect(result.moves[1].kind).toBe('rapid');
    expect(result.moves[1].start.x).toBeCloseTo(10, 9);
    expect(result.moves[1].end.x).toBeCloseTo(-10, 9);
    expect(result.moves[2].kind).toBe('rapid');
    expect(result.moves[2].start.x).toBeCloseTo(-10, 9);
    expect(result.moves[2].end.x).toBeCloseTo(0, 9);
    expect(result.stats.rapidLengthMm).toBeCloseTo(30, 9);
    expect(result.stats.cutLengthMm).toBeCloseTo(10, 9);
  });

  it('G91 G28 X0 从当前点返回机械参考点（偏置为 0 时回到 X0）', () => {
    const result = sim('G90 G21 G17 G54\nG0 X0 Y0 Z0\nG1 X10. F100\nG91 G28 X0\nG90\nM30', {
      offsets: { G54: { x: 10, y: 0, z: 0 } },
    });
    expect(errors(result)).toEqual([]);
    expect(result.moves).toHaveLength(2);
    const ret = result.moves[1];
    expect(ret.kind).toBe('rapid');
    expect(ret.start.x).toBeCloseTo(10, 9);
    expect(ret.end.x).toBeCloseTo(-10, 9);
    expect(ret.end.y).toBeCloseTo(0, 9);
    expect(ret.end.z).toBeCloseTo(0, 9);
  });

  it('G28 先在绝对坐标下到中间点，再回机械参考点；可用轴地址选择轴', () => {
    const result = sim('G90 G21 G17 G54\nG0 X20. Y10. Z30.\nG28 Z10.\nM30');
    expect(errors(result)).toEqual([]);
    expect(result.moves).toHaveLength(3);
    expect(result.moves[0].end).toEqual({ x: 20, y: 10, z: 30 });
    expect(result.moves[1].end).toEqual({ x: 20, y: 10, z: 10 });
    expect(result.moves[2].end).toEqual({ x: 20, y: 10, z: 0 });
    // G90 绝对模式：先到中间点 Z10，再从中间点返回机械参考点 Z0；两段均为 rapid。
    expect(result.moves[1].start).toEqual({ x: 20, y: 10, z: 30 });
    expect(result.moves[2].start).toEqual({ x: 20, y: 10, z: 10 });
  });

  it('G52 X5 设置局部坐标偏置并产生不连续，G52 X0 清除', () => {
    const result = sim('G90 G21 G17 G54\nG0 X0 Y0 Z0\nG1 X10. F100\nG52 X5.\nG1 X0. F100\nG52 X0.\nG1 X10. F100\nM30');
    expect(errors(result)).toEqual([]);
    expect(result.moves).toHaveLength(3);
    expect(result.moves[1].start.x).toBeCloseTo(5, 9);
    expect(result.moves[1].end.x).toBeCloseTo(0, 9);
    // 清除 G52 后当前机床位置 plot 复用局部 5 → 回到 5，再从 5 切到 10。
    expect(result.moves[2].start.x).toBeCloseTo(5, 9);
    expect(result.moves[2].end.x).toBeCloseTo(10, 9);
    expect(result.stats.cutLengthMm).toBeCloseTo(20, 9);
  });

  it('G51 P2 / P2000 缩放刀路与坐标，G50 取消缩放', () => {
    const direct = sim('G90 G21 G17 G54\nG0 X0 Y0 Z0\nG51 P2\nG1 X10. F100\nG50\nG1 X30. F100\nM30');
    expect(errors(direct)).toEqual([]);
    expect(warnings(direct)).toEqual([]);
    expect(direct.diagnostics.some((d) => d.code === 'SCALE_APPLIED' && d.severity === 'info')).toBe(true);
    expect(direct.moves[0].end.x).toBeCloseTo(20, 9);
    expect(direct.moves[0].lengthMm).toBeCloseTo(20, 9);
    expect(direct.moves[1].start.x).toBeCloseTo(20, 9);
    expect(direct.moves[1].end.x).toBeCloseTo(30, 9);

    const scaledP = sim('G90 G21 G17\nG0 X0 Y0 Z0\nG51 P2000\nG1 X10. F100\nM30');
    expect(errors(scaledP)).toEqual([]);
    expect(scaledP.moves[0].end.x).toBeCloseTo(20, 9);

    const p1500 = sim('G90 G21 G17\nG0 X0 Y0 Z0\nG51 P1500\nG1 X10. F100\nM30');
    expect(p1500.moves[0].end.x).toBeCloseTo(15, 9);
  });

  it('G43/G49 刀长补偿只记录，不改变 X/Y/Z 刀路几何或目标坐标', () => {
    const withComp = sim('G90 G21 G17 G54\nG0 X0 Y0 Z50.\nG43 H01 Z10.\nG1 Z-2. F100\nG49\nG0 Z20.\nM30');
    expect(errors(withComp)).toEqual([]);
    expect(withComp.moves.map((m) => m.end.z)).toEqual([50, 10, -2, 20]);
    expect(withComp.moves[1].kind).toBe('rapid');
  });

  it('G54.1 Pn 给出 warning、不报 error，并保持坐标连续性', () => {
    const result = sim('G90 G21 G17\nG54.1 P1\nG0 X0 Y0 Z0\nG1 X10. F100\nM30');
    expect(errors(result)).toEqual([]);
    expect(warnings(result).some((d) => d.code === 'G54_1_EXTENDED')).toBe(true);
    expect(result.moves).toHaveLength(1);
    expect(result.moves[0].end.x).toBe(10);

    const missing = sim('G54.1\nG0 X0\nM30');
    expect(errors(missing).some((d) => d.code === 'G54_1_MISSING_P')).toBe(true);
  });
});

describe('诊断、未支持指令与稳健性', () => {
  it('空程序：无刀路、无 error，带 info 提示与有限统计', () => {
    const result = sim('');
    expect(errors(result)).toEqual([]);
    expect(result.moves).toEqual([]);
    expect(result.diagnostics.some((d) => d.code === 'EMPTY_PROGRAM' && d.severity === 'info')).toBe(true);
    expect(result.stats).toMatchObject({ lineCount: 0, moveCount: 0, cutMoveCount: 0, rapidMoveCount: 0, cycleHoleCount: 0 });
    expect(result.stats.min).toEqual({ x: 0, y: 0, z: 0 });
    expect(result.stats.max).toEqual({ x: 0, y: 0, z: 0 });
    expect(result.stats.programEnd).toBe('EOF');
    expect(Number.isFinite(result.stats.durationSec)).toBe(true);
  });

  it('只有注释/头部的程序不报 error，并提示没有生成刀路', () => {
    const result = sim('%\n(ONLY COMMENTS)\n%');
    expect(errors(result)).toEqual([]);
    expect(result.moves).toEqual([]);
    expect(result.diagnostics.some((d) => d.code === 'NO_MOTION' && d.severity === 'info')).toBe(true);
  });

  it('G/M 未知代码与无法识别文本只给 warning，不中断后续有效运动', () => {
    const result = sim('G90 G21 G17\nG0 X0 Y0 Z0\nG123\nG124 X5.\nM999\nM998\nG1 X10. F100\nGOTO100\nHELLO\nM30');
    expect(errors(result)).toEqual([]);
    const ws = warnings(result);
    expect(ws.filter((d) => d.code === 'UNKNOWN_G')).toHaveLength(1);
    expect(ws.filter((d) => d.code === 'UNKNOWN_M')).toHaveLength(1);
    expect(ws.some((d) => d.code === 'MALFORMED_TEXT')).toBe(true);
    expect(ws.some((d) => d.code === 'MACRO_UNSUPPORTED')).toBe(true);
    expect(result.moves).toHaveLength(1);
    expect(result.moves[0].kind).toBe('linear');
    expect(result.moves[0].end.x).toBe(10);
    expect(result.stats.programEnd).toBe('M30');
  });

  it('宏程序变量/IF/WHILE/G65 行被跳过并给 warning，但后续普通 G 代码可继续运行', () => {
    const code = '#1=10\nWHILE [#1 GT 0] DO1\nIF [#1 EQ 1] GOTO 100\nG65 P9010 X10.\nG0 X10.\nG91 G1 Y5. F100\nM30';
    const result = sim(code);
    expect(errors(result)).toEqual([]);
    expect(warnings(result).filter((d) => d.code === 'MACRO_UNSUPPORTED')).toHaveLength(1);
    expect(result.moves).toHaveLength(2);
    expect(result.moves[0].kind).toBe('rapid');
    expect(result.moves[0].end.x).toBe(10);
    expect(result.moves[1].kind).toBe('linear');
    expect(result.moves[1].end.y).toBe(5);
  });

  it('G68 坐标旋转给 warning，旋转期间相关运动被跳过，G69 后恢复', () => {
    const result = sim('G90 G21 G17\nG0 X0 Y0 Z0\nG41 G1 X10. Y0. F100\nG68 X0 Y0 R45.\nX20. Y0.\nG69\nX30. Y0.\nM30');
    expect(errors(result)).toEqual([]);
    const ws = warnings(result);
    expect(ws.some((d) => d.code === 'CUTTER_COMP_NOT_APPLIED')).toBe(true);
    expect(ws.some((d) => d.code === 'ROTATION_UNSUPPORTED')).toBe(true);
    expect(ws.some((d) => d.code === 'TRANSFORM_MOTION_SKIPPED')).toBe(true);
    expect(result.moves.some((m) => Math.abs(m.end.x - 20) < 1e-6)).toBe(false);
    expect(result.moves[result.moves.length - 1].end).toEqual({ x: 30, y: 0, z: 0 });
    expect(result.stats.cutLengthMm).toBeCloseTo(30, 9);
  });

  it('G51.1 等非整数未支持 G 代码给 warning，不崩溃', () => {
    const result = sim('G90 G21 G17\nG0 X0 Y0 Z0\nG51.1 X0\nG90.1\nG1 X10. F100\nM30');
    expect(errors(result)).toEqual([]);
    expect(warnings(result).some((d) => d.code === 'UNKNOWN_G')).toBe(true);
    expect(result.moves[0].end.x).toBe(10);
  });

  it('手动选择机床覆盖自动识别并记录 machineSource；Mazatrol 提示不作为 error', () => {
    const result = sim(getSample('fanuc-bracket')!.code, { machine: 'brother' });
    expect(result.machine).toBe('brother');
    expect(result.machineSource).toBe('selected');
    expect(result.dialectNote).toContain('手动选择');
    expect(errors(result)).toEqual([]);

    const mazatrol = sim('(MAZATROL PROGRAM)\nG0 X0\nM30');
    expect(mazatrol.machine).toBe('mazak');
    expect(errors(mazatrol)).toEqual([]);
    expect(warnings(mazatrol).some((d) => d.code === 'MAZATROL_UNSUPPORTED')).toBe(true);
  });

  it('未知 A/B/C/U/V/W 轴地址被忽略并给一次 warning，XYZ 运动仍正确', () => {
    const result = sim('G90 G21 G17\nG0 X0 Y0 Z0 A10.\nG1 X10. F100 C20.\nM30');
    expect(errors(result)).toEqual([]);
    expect(warnings(result).filter((d) => d.code === 'AXIS_UNSUPPORTED')).toHaveLength(1);
    expect(result.moves).toHaveLength(1);
    expect(result.moves[0].end).toEqual({ x: 10, y: 0, z: 0 });
  });

  it('多个 O 程序共存时从程序开头顺序执行，主程序 M30 不会误跑后面的子程序', () => {
    const result = sim('O1000\nG0 X0 Y0 Z0\nG1 X10. F100\nM30\nO2000\nG0 X100. Y100.\nG1 X200. Y200.\nM99');
    expect(errors(result)).toEqual([]);
    expect(result.moves).toHaveLength(1);
    expect(result.moves[0].end).toEqual({ x: 10, y: 0, z: 0 });
    expect(result.stats.lineCount).toBe(8);
  });

  it('生成结果具备完整的刀路字段，直线至少 2 点，圆弧有采样点', () => {
    const result = sim('G90 G21 G17 G54\nT1 M06\nS5000 M03\nG0 X0 Y0 Z5.\nG1 Z-1. F100\nG3 X10. Y10. I0. J10. F300\nG0 Z10.\nM30');
    expect(errors(result)).toEqual([]);
    expect(result.moves.length).toBeGreaterThan(1);
    for (const move of result.moves) {
      expect(move.id).toBeGreaterThanOrEqual(0);
      expect(move.line).toBeGreaterThan(0);
      expect(typeof move.block).toBe('string');
      expect(move.tool).toBe(1);
      expect(move.spindle).toBe(5000);
      expect(['G17', 'G18', 'G19']).toContain(move.plane);
      expect(move.points.length).toBeGreaterThanOrEqual(2);
      expect(move.points[0]).toEqual(move.start);
      expect(move.points[move.points.length - 1]).toEqual(move.end);
      expect(Number.isFinite(move.lengthMm)).toBe(true);
      expect(move.lengthMm).toBeGreaterThan(0);
    }
    expect(result.moves.map((m) => m.id)).toEqual(result.moves.map((_, index) => index));
  });
});
